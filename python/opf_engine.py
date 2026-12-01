#!/usr/bin/env python3
"""Synthetic DC-OPF benchmark with trainable neural operators; not production grid control."""
from __future__ import annotations

import json
import math
import sys
import time
from typing import Any

import numpy as np
import torch
from scipy.optimize import linprog  # type: ignore[import-not-found]
from torch import nn
from torch.nn import functional as F

SUPPORTED_BUSES = (14, 30, 57, 118, 300)
MODEL_IDS = ("mlp", "fno", "wno", "lno", "deeponet")
LABELS = {
    "mlp": "MLP (multilayer perceptron)",
    "fno": "FNO (Fourier Neural Operator)",
    "wno": "WNO (Haar Wavelet Neural Operator)",
    "lno": "LNO (Laplace Neural Operator)",
    "deeponet": "DeepONet (Deep Operator Network)",
}
DESCRIPTIONS = {
    "mlp": "Dense network maps the normalized demand and bus-coordinate profile to bus generation shares.",
    "fno": "Fourier Neural Operator with learned low-frequency spectral mixing over the bus-index signal.",
    "wno": "Wavelet Neural Operator with learned multiscale mixing in a differentiable Haar basis.",
    "lno": "Laplace Neural Operator with learnable positive poles and channel-wise residue kernels.",
    "deeponet": "DeepONet branch samples demand at fixed sensors; trunk maps bus coordinates and local demand features.",
}


def case_for(n: int) -> dict[str, Any]:
    rng = np.random.default_rng(9100 + n)
    mean_load = 38.0
    load = rng.uniform(0.55, 1.45, n) * mean_load
    edges = []
    pairs = set()
    for i in range(n):
        pairs.add((i, (i + 1) % n))
    for i in range(n):
        j = (i + max(3, n // 9)) % n
        if i != j:
            pairs.add(tuple(sorted((i, j))))
        if i % 3 == 0:
            j = (i + max(5, n // 4)) % n
            if i != j:
                pairs.add(tuple(sorted((i, j))))
    for k, (a, b) in enumerate(sorted(pairs)):
        x = float(rng.uniform(0.08, 0.22))
        limit = float(max(150, mean_load * (0.17 * n) + rng.uniform(-20, 45)))
        edges.append({"from": a, "to": b, "x": x, "limit": limit, "id": f"L{k + 1:03d}"})
    gcount = min(16, max(3, round(n / 22)))
    gen_buses = sorted(set([0] + [round(i * (n - 1) / (gcount - 1)) for i in range(gcount)]))
    costs = np.linspace(18.0, 46.0, len(gen_buses))
    total = float(load.sum())
    gens = [{"bus": b, "cost": float(costs[i]), "pmax": float(total * (0.32 if i == 0 else 0.42)), "pmin": 0.0}
            for i, b in enumerate(gen_buses)]
    return {"n": n, "load": load, "edges": edges, "gens": gens}


def network_matrix(case: dict[str, Any]) -> np.ndarray:
    n = case["n"]
    bbus = np.zeros((n, n), dtype=float)
    for edge in case["edges"]:
        i, j, b = edge["from"], edge["to"], 100.0 / edge["x"]
        bbus[i, i] += b
        bbus[j, j] += b
        bbus[i, j] -= b
        bbus[j, i] -= b
    return bbus


def dcopf(case: dict[str, Any], demand: np.ndarray) -> dict[str, Any]:
    """Reference linear DC-OPF solved by SciPy HiGHS."""
    n, edges, gens = case["n"], case["edges"], case["gens"]
    ng, nv = len(gens), n + len(gens)
    bbus = network_matrix(case)
    aeq = np.zeros((n, nv))
    aeq[:, :n] = bbus
    for k, gen in enumerate(gens):
        aeq[gen["bus"], n + k] = -1.0
    aub = np.zeros((2 * len(edges), nv))
    bub = np.zeros(2 * len(edges))
    for k, edge in enumerate(edges):
        b, i, j = 100.0 / edge["x"], edge["from"], edge["to"]
        aub[2 * k, i], aub[2 * k, j], bub[2 * k] = b, -b, edge["limit"]
        aub[2 * k + 1, i], aub[2 * k + 1, j], bub[2 * k + 1] = -b, b, edge["limit"]
    c = np.r_[np.zeros(n), np.array([g["cost"] for g in gens])]
    bounds = [(0.0, 0.0)] + [(None, None)] * (n - 1) + [(g["pmin"], g["pmax"]) for g in gens]
    res = linprog(c, A_ub=aub, b_ub=bub, A_eq=aeq, b_eq=-demand, bounds=bounds, method="highs")
    if not res.success:
        raise RuntimeError("DC-OPF did not converge: " + res.message)
    theta, pg = res.x[:n], res.x[n:]
    flows = np.asarray([100.0 / e["x"] * (theta[e["from"]] - theta[e["to"]]) for e in edges])
    return {"theta": theta, "pg": pg, "flows": flows, "cost": float(res.fun)}


class DenseMLP(nn.Module):
    def __init__(self, n: int, width: int):
        super().__init__()
        self.layers = nn.Sequential(nn.Linear(n * 2, width), nn.Tanh(), nn.Linear(width, width), nn.Tanh(), nn.Linear(width, n))

    def forward(self, features: torch.Tensor) -> torch.Tensor:
        return self.layers(features.flatten(start_dim=1))


class SpectralBlock(nn.Module):
    """Real-valued pointwise residual plus learned complex Fourier multipliers."""
    def __init__(self, width: int, modes: int):
        super().__init__()
        self.modes = modes
        self.weight_real = nn.Parameter(torch.randn(modes, width, width) * (1.0 / width))
        self.weight_imag = nn.Parameter(torch.randn(modes, width, width) * (1.0 / width))
        self.pointwise = nn.Linear(width, width)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        spectrum = torch.fft.rfft(x, dim=1)
        count = min(self.modes, spectrum.shape[1])
        weights = torch.complex(self.weight_real[:count], self.weight_imag[:count])
        mixed = torch.einsum("bmi,mio->bmo", spectrum[:, :count], weights)
        out = torch.zeros_like(spectrum)
        out[:, :count] = mixed
        return F.gelu(torch.fft.irfft(out, n=x.shape[1], dim=1) + self.pointwise(x))


class FourierOperator(nn.Module):
    def __init__(self, n: int, width: int, modes: int, layers: int):
        super().__init__()
        self.lift = nn.Linear(2, width)
        self.blocks = nn.ModuleList([SpectralBlock(width, modes) for _ in range(layers)])
        self.head = nn.Sequential(nn.Linear(width, width), nn.GELU(), nn.Linear(width, 1))

    def forward(self, features: torch.Tensor) -> torch.Tensor:
        x = self.lift(features)
        for block in self.blocks:
            x = block(x)
        return self.head(x).squeeze(-1)


class HaarWaveletOperator(nn.Module):
    """Learned multiscale channel transforms around an orthonormal Haar DWT/IDWT."""
    def __init__(self, n: int, width: int, levels: int):
        super().__init__()
        self.n = n
        self.levels = min(levels, max(1, math.ceil(math.log2(n))))
        self.lift = nn.Linear(2, width)
        self.detail_mix = nn.ModuleList([nn.Linear(width, width) for _ in range(self.levels)])
        self.approx_mix = nn.ModuleList([nn.Linear(width, width) for _ in range(self.levels)])
        self.head = nn.Sequential(nn.Linear(width, width), nn.GELU(), nn.Linear(width, 1))

    def forward(self, features: torch.Tensor) -> torch.Tensor:
        x = self.lift(features)
        padded = 1 << math.ceil(math.log2(self.n))
        if padded > self.n:
            x = F.pad(x.transpose(1, 2), (0, padded - self.n)).transpose(1, 2)
        approx = x
        details = []
        scale = math.sqrt(2.0)
        for d_layer, a_layer in zip(self.detail_mix, self.approx_mix):
            even, odd = approx[:, 0::2], approx[:, 1::2]
            detail = d_layer((even - odd) / scale)
            approx = a_layer((even + odd) / scale)
            details.append(detail)
        for detail in reversed(details):
            even = (approx + detail) / scale
            odd = (approx - detail) / scale
            approx = torch.stack((even, odd), dim=2).flatten(1, 2)
        return self.head(approx[:, :self.n]).squeeze(-1)


class LaplaceOperator(nn.Module):
    """Learnable exponential pole-residue kernel with a stable positive decay rate."""
    def __init__(self, n: int, width: int, pole_count: int):
        super().__init__()
        self.lift = nn.Linear(2, width)
        self.raw_poles = nn.Parameter(torch.linspace(-1.0, 2.0, pole_count).unsqueeze(1).repeat(1, width))
        self.residues = nn.Parameter(torch.randn(pole_count, width) * 0.05)
        self.local = nn.ModuleList([nn.Linear(width, width) for _ in range(3)])
        self.head = nn.Sequential(nn.Linear(width, width), nn.GELU(), nn.Linear(width, 1))
        coords = torch.linspace(0.0, 1.0, n)
        self.register_buffer("distance", torch.abs(coords[:, None] - coords[None, :]))

    def forward(self, features: torch.Tensor) -> torch.Tensor:
        x = self.lift(features)
        decay = F.softplus(self.raw_poles) + 1e-3
        # K_ijw = sum_p residue_pw * exp(-pole_pw * |i-j|).
        kernel = torch.einsum("pw,ijpw->ijw", self.residues, torch.exp(-self.distance[:, :, None, None] * decay[None, None, :, :]))
        for layer in self.local:
            x = F.gelu(layer(x) + torch.einsum("ijw,bjw->biw", kernel, x))
        return self.head(x).squeeze(-1)


class DeepONet(nn.Module):
    """Branch encodes fixed demand sensors; trunk encodes each output bus."""
    def __init__(self, n: int, width: int, sensor_count: int, latent_width: int):
        super().__init__()
        count = min(n, sensor_count)
        self.register_buffer("sensor_indices", torch.linspace(0, n - 1, count).round().long())
        self.branch = nn.Sequential(nn.Linear(count, width), nn.Tanh(), nn.Linear(width, latent_width))
        self.trunk = nn.Sequential(nn.Linear(2, width), nn.Tanh(), nn.Linear(width, latent_width))
        self.bias = nn.Parameter(torch.zeros(()))

    def forward(self, features: torch.Tensor) -> torch.Tensor:
        sensors = features[:, self.sensor_indices, 0]
        branch = self.branch(sensors)
        trunk = self.trunk(features)
        return torch.einsum("bw,bnw->bn", branch, trunk) / math.sqrt(branch.shape[-1]) + self.bias


def build_model(model_id: str, n: int, settings: dict[str, Any]) -> nn.Module:
    width = settings["hiddenWidth"]
    if model_id == "mlp":
        return DenseMLP(n, width)
    if model_id == "fno":
        return FourierOperator(n, width, settings["modes"], settings["layers"])
    if model_id == "wno":
        return HaarWaveletOperator(n, width, settings["waveletLevels"])
    if model_id == "lno":
        return LaplaceOperator(n, width, settings["poleCount"])
    return DeepONet(n, width, settings["sensorCount"], settings["latentWidth"])


def _integer(value: Any, name: str, low: int, high: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise ValueError(f"{name} must be an integer from {low} to {high}")
    return value


def _number(value: Any, name: str, low: float, high: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)) or not low <= float(value) <= high:
        raise ValueError(f"{name} must be a finite number from {low} to {high}")
    return float(value)


def validate_payload(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Input must be a JSON object")
    n = _integer(payload.get("busCount", 14), "busCount", 14, 300)
    if n not in SUPPORTED_BUSES:
        raise ValueError("Supported demo sizes are 14, 30, 57, 118, and 300 buses")
    legacy_samples = payload.get("trainingSamples", 24)
    config = payload.get("config", {})
    if not isinstance(config, dict):
        raise ValueError("config must be an object")
    samples = _integer(config.get("trainingSamples", legacy_samples), "config.trainingSamples", 2, 256)
    seed_value = config.get("seed", payload.get("seed", 2026))
    seed = _integer(seed_value, "seed", 0, 2**32 - 1)
    selected = config.get("selectedModels", list(MODEL_IDS))
    if not isinstance(selected, list) or not selected or any(not isinstance(m, str) or m not in MODEL_IDS for m in selected):
        raise ValueError("config.selectedModels must be a non-empty list of supported model ids")
    if len(set(selected)) != len(selected):
        raise ValueError("config.selectedModels cannot contain duplicates")
    raw_settings = config.get("modelSettings", {})
    if not isinstance(raw_settings, dict) or any(k not in MODEL_IDS for k in raw_settings):
        raise ValueError("config.modelSettings must map supported model ids to settings objects")
    accepted = {"epochs", "timeLimitSeconds", "learningRate", "hiddenWidth", "modes", "layers", "waveletLevels", "poleCount", "sensorCount", "latentWidth"}
    settings_by_model = {}
    for model_id in selected:
        overrides = raw_settings.get(model_id, {})
        if not isinstance(overrides, dict) or set(overrides) - accepted:
            raise ValueError(f"modelSettings.{model_id} has invalid fields")
        settings = {"epochs": 12, "timeLimitSeconds": 2.0, "learningRate": 0.005, "hiddenWidth": 32,
                    "modes": 12, "layers": 3, "waveletLevels": 3, "poleCount": 4, "sensorCount": min(16, n), "latentWidth": 32}
        settings.update(overrides)
        settings["epochs"] = _integer(settings["epochs"], f"{model_id}.epochs", 1, 1000)
        settings["timeLimitSeconds"] = _number(settings["timeLimitSeconds"], f"{model_id}.timeLimitSeconds", 0.05, 120.0)
        settings["learningRate"] = _number(settings["learningRate"], f"{model_id}.learningRate", 1e-5, 0.1)
        settings["hiddenWidth"] = _integer(settings["hiddenWidth"], f"{model_id}.hiddenWidth", 4, 256)
        settings["modes"] = _integer(settings["modes"], f"{model_id}.modes", 1, 128)
        settings["layers"] = _integer(settings["layers"], f"{model_id}.layers", 1, 6)
        settings["waveletLevels"] = _integer(settings["waveletLevels"], f"{model_id}.waveletLevels", 1, 8)
        settings["poleCount"] = _integer(settings["poleCount"], f"{model_id}.poleCount", 1, 16)
        settings["sensorCount"] = _integer(settings["sensorCount"], f"{model_id}.sensorCount", 2, n)
        settings["latentWidth"] = _integer(settings["latentWidth"], f"{model_id}.latentWidth", 4, 128)
        settings_by_model[model_id] = settings
    return {"busCount": n, "seed": seed, "trainingSamples": samples, "selectedModels": selected, "modelSettings": settings_by_model}


def generated_dataset(case: dict[str, Any], samples: int, seed: int) -> tuple[torch.Tensor, torch.Tensor, np.ndarray]:
    """Create one deterministic supervised dataset reused by all selected models."""
    rng = np.random.default_rng(seed + case["n"])
    base = case["load"]
    gen_buses = [g["bus"] for g in case["gens"]]
    gen_mask = np.zeros(case["n"], dtype=np.float32)
    gen_mask[gen_buses] = 1.0
    coords = np.linspace(0.0, 1.0, case["n"], dtype=np.float32)
    feature_rows, target_rows = [], []
    for _ in range(samples):
        demand = base * rng.uniform(0.82, 1.18, case["n"])
        solution = dcopf(case, demand)
        features = np.stack((demand / base, coords), axis=-1).astype(np.float32)
        target = np.zeros(case["n"], dtype=np.float32)
        target[gen_buses] = solution["pg"] / demand.sum()
        feature_rows.append(features)
        target_rows.append(target)
    return torch.tensor(np.stack(feature_rows)), torch.tensor(np.stack(target_rows)), gen_mask


def train_model(model_id: str, settings: dict[str, Any], features: torch.Tensor, targets: torch.Tensor,
                gen_mask: np.ndarray, seed: int) -> tuple[nn.Module, int, float, float, bool]:
    torch.manual_seed(seed)
    torch.set_num_threads(1)
    n = features.shape[1]
    model = build_model(model_id, n, settings).cpu()
    mask = torch.tensor(gen_mask, dtype=torch.float32)
    val_count = max(1, int(round(len(features) * 0.2)))
    if len(features) > 1:
        val_count = min(val_count, len(features) - 1)
    train_x, val_x = features[:-val_count], features[-val_count:]
    train_y, val_y = targets[:-val_count], targets[-val_count:]
    optimizer = torch.optim.Adam(model.parameters(), lr=settings["learningRate"])
    started = time.perf_counter()
    completed = 0
    time_limit_reached = False
    validation_loss = float("inf")
    best_state = None
    for _ in range(settings["epochs"]):
        model.train()
        optimizer.zero_grad(set_to_none=True)
        prediction = F.softplus(model(train_x)) * mask
        loss = torch.mean((prediction - train_y) ** 2)
        loss.backward()
        optimizer.step()
        model.eval()
        with torch.no_grad():
            current_loss = float(torch.mean((F.softplus(model(val_x)) * mask - val_y) ** 2).item())
        if current_loss < validation_loss:
            validation_loss = current_loss
            best_state = {key: value.detach().clone() for key, value in model.state_dict().items()}
        completed += 1
        if time.perf_counter() - started >= settings["timeLimitSeconds"]:
            time_limit_reached = True
            break
    if best_state is not None:
        model.load_state_dict(best_state)
    return model, completed, time.perf_counter() - started, validation_loss, time_limit_reached


def rounded(value: float, digits: int = 3) -> float:
    return round(float(value), digits)


def main(payload: Any) -> dict[str, Any]:
    config = validate_payload(payload)
    n, seed = config["busCount"], config["seed"]
    case = case_for(n)
    base = case["load"]
    rng = np.random.default_rng(seed + 100_003 + n)
    demand = base * rng.uniform(0.91, 1.09, n)
    ref_started = time.perf_counter()
    ref = dcopf(case, demand)
    reference_seconds = time.perf_counter() - ref_started

    features, targets, gen_mask = generated_dataset(case, config["trainingSamples"], seed)
    models, model_meta = {}, {}
    for index, model_id in enumerate(config["selectedModels"]):
        settings = config["modelSettings"][model_id]
        model, completed, train_seconds, val_loss, time_limit_reached = train_model(
            model_id, settings, features, targets, gen_mask, seed + 701 + 97 * index
        )
        models[model_id] = model
        model_meta[model_id] = {"configuredEpochs": settings["epochs"], "completedEpochs": completed,
                                "timeLimitSeconds": settings["timeLimitSeconds"], "timeLimitReached": time_limit_reached,
                                "trainingSeconds": train_seconds, "validationLoss": val_loss}

    inference_features = torch.tensor(np.stack((demand / base, np.linspace(0.0, 1.0, n)), axis=-1), dtype=torch.float32).unsqueeze(0)
    gen_buses = [g["bus"] for g in case["gens"]]
    cheapest = int(np.argmin([g["cost"] for g in case["gens"]]))
    predicted: dict[str, dict[str, Any]] = {}
    bbus = network_matrix(case)
    for model_id, model in models.items():
        model.eval()
        with torch.no_grad():
            shares = (F.softplus(model(inference_features))[0].numpy() * gen_mask)
        gen_pg = shares[gen_buses] * float(demand.sum())
        # This is only a power-balance demonstration; do not project onto generator limits.
        gen_pg[cheapest] += float(demand.sum() - gen_pg.sum())
        bus_generation = np.zeros(n)
        bus_generation[gen_buses] = gen_pg
        injection = bus_generation - demand
        theta = np.zeros(n)
        indices = list(range(1, n))
        theta[indices] = np.linalg.solve(bbus[np.ix_(indices, indices)], injection[indices])
        flows = np.asarray([100.0 / e["x"] * (theta[e["from"]] - theta[e["to"]]) for e in case["edges"]])
        cost = float(sum(g["cost"] * gen_pg[k] for k, g in enumerate(case["gens"])) )
        max_over = max([max(0.0, abs(float(f)) - e["limit"]) for f, e in zip(flows, case["edges"])] + [0.0])
        violations = sum(1 for k, g in enumerate(case["gens"]) if gen_pg[k] > g["pmax"] + 0.01 or gen_pg[k] < g["pmin"] - 0.01)
        max_gen_over = max([max(0.0, float(gen_pg[k] - g["pmax"])) for k, g in enumerate(case["gens"])] + [0.0])
        mae = float(np.mean(np.abs(gen_pg - ref["pg"])))
        predicted[model_id] = {"generation": bus_generation, "theta": theta, "flows": flows, "genPg": gen_pg,
                               "metrics": {"label": LABELS[model_id], "estimatedCost": rounded(cost, 2),
                                           "dispatchMaeMW": rounded(mae), "overloadedBranches": int(sum(abs(f) > e["limit"] for f, e in zip(flows, case["edges"]))),
                                           "maxBranchOverloadMW": rounded(max_over), "generatorLimitViolations": int(violations),
                                           "maxGeneratorOverMW": rounded(max_gen_over), **model_meta[model_id]}}

    bus_ref = np.zeros(n)
    bus_gen_limit = np.zeros(n)
    for k, g in enumerate(case["gens"]):
        bus_ref[g["bus"]] += ref["pg"][k]
        bus_gen_limit[g["bus"]] += g["pmax"]
    buses = []
    for i in range(n):
        predictions = {model_id: {"generationMW": rounded(result["generation"][i]),
                                  "angleDeg": rounded(math.degrees(float(result["theta"][i])), 4),
                                  "netMW": rounded(result["generation"][i] - demand[i])}
                      for model_id, result in predicted.items()}
        buses.append({"bus": i + 1, "loadMW": rounded(demand[i]), "generationRefMW": rounded(bus_ref[i]),
                      "angleRefDeg": rounded(math.degrees(float(ref["theta"][i])), 4), "netRefMW": rounded(bus_ref[i] - demand[i]),
                      "generationLimitMW": rounded(bus_gen_limit[i]), "predictions": predictions})
    branches = []
    for k, edge in enumerate(case["edges"]):
        branch_predictions = {model_id: {"flowMW": rounded(result["flows"][k]),
                                         "utilizationPct": rounded(abs(result["flows"][k]) / edge["limit"] * 100, 2)}
                             for model_id, result in predicted.items()}
        branches.append({"id": edge["id"], "fromBus": edge["from"] + 1, "toBus": edge["to"] + 1,
                         "limitMW": rounded(edge["limit"], 2), "flowRefMW": rounded(ref["flows"][k]),
                         "utilizationRefPct": rounded(abs(ref["flows"][k]) / edge["limit"] * 100, 2),
                         "predictions": branch_predictions})
    generators = []
    for k, gen in enumerate(case["gens"]):
        generators.append({"id": f"G{k + 1:02d}", "bus": gen["bus"] + 1, "costPerMWh": gen["cost"],
                           "pminMW": gen["pmin"], "pmaxMW": rounded(gen["pmax"]), "referenceMW": rounded(ref["pg"][k]),
                           "predictions": {model_id: rounded(result["genPg"][k]) for model_id, result in predicted.items()}})
    model_metrics = {model_id: result["metrics"] for model_id, result in predicted.items()}
    return {
        "case": {"name": f"Synthetic {n}-bus mesh", "busCount": n, "generatorCount": len(case["gens"]),
                 "branchCount": len(case["edges"]), "source": "GridBench deterministic synthetic topology"},
        "provenance": {"status": "DEMO · SYNTHETIC · NOT CONSTRAINED PREDICTION", "solver": "SciPy HiGHS linear program",
                       "formulation": "DC-OPF (linear active-power approximation)", "modelDescriptions": DESCRIPTIONS,
                       "predictionCaveat": "Neural outputs are supervised estimates, not constrained OPF solutions. Non-generator buses are masked and predicted dispatch is rebalanced at the cheapest unit for power balance only; generator and branch violations are measured, not prevented.",
                       "licensedPowerFactory": False, "officialTestCase": False},
        "configuration": {"seed": seed, "trainingSamples": config["trainingSamples"], "selectedModels": config["selectedModels"],
                          "modelSettings": config["modelSettings"]},
        "summary": {"referenceCost": rounded(ref["cost"], 2), "referenceMaxLineUtilizationPct": rounded(max(b["utilizationRefPct"] for b in branches), 2),
                    "solveSeconds": rounded(reference_seconds, 4), "modelMetrics": model_metrics},
        "buses": buses, "branches": branches, "generators": generators,
    }


if __name__ == "__main__":
    try:
        torch.set_num_threads(1)
        data = json.load(sys.stdin)
        print(json.dumps(main(data), separators=(",", ":"), allow_nan=False))
    except Exception as exc:
        print(json.dumps({"error": str(exc)}), file=sys.stderr)
        sys.exit(1)
