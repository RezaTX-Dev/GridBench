#!/usr/bin/env python3
"""Synthetic DC-OPF and MLP benchmark worker; results are demo data, not validated ACOPF."""
import json
import sys
import time
import numpy as np
from scipy.optimize import linprog  # type: ignore[import-not-found]  # Installed from python/requirements.txt in the runtime image.


def case_for(n):
    rng = np.random.default_rng(9100 + n)
    mean_load = 38.0
    load = rng.uniform(0.55, 1.45, n) * mean_load
    edges = []
    # A connected ring plus deterministic chords gives reproducible synthetic cases.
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
        # Scale ratings with system size; the generated network is synthetic and
        # should remain feasible for each advertised case size and load scenario.
        limit = float(max(150, mean_load * (0.17 * n) + rng.uniform(-20, 45)))
        edges.append({"from": a, "to": b, "x": x, "limit": limit, "id": f"L{k + 1:03d}"})
    gcount = min(16, max(3, round(n / 22)))
    gen_buses = sorted(set([0] + [round(i * (n - 1) / (gcount - 1)) for i in range(gcount)]))
    costs = np.linspace(18.0, 46.0, len(gen_buses))
    total = float(load.sum())
    gens = [{"bus": b, "cost": float(costs[i]), "pmax": float(total * (0.32 if i == 0 else 0.42)), "pmin": 0.0}
            for i, b in enumerate(gen_buses)]
    return {"n": n, "load": load, "edges": edges, "gens": gens}


def dcopf(case, demand):
    n, edges, gens = case["n"], case["edges"], case["gens"]
    ng, nv = len(gens), n + len(gens)
    bbus = np.zeros((n, n), dtype=float)
    for e in edges:
        i, j, b = e["from"], e["to"], 100.0 / e["x"]
        bbus[i, i] += b; bbus[j, j] += b
        bbus[i, j] -= b; bbus[j, i] -= b
    aeq = np.zeros((n, nv)); aeq[:, :n] = bbus
    for k, g in enumerate(gens):
        aeq[g["bus"], n + k] = -1.0
    aub = np.zeros((2 * len(edges), nv)); bub = np.zeros(2 * len(edges))
    for k, e in enumerate(edges):
        b = 100.0 / e["x"]; i, j = e["from"], e["to"]
        aub[2*k, i] = b; aub[2*k, j] = -b; bub[2*k] = e["limit"]
        aub[2*k+1, i] = -b; aub[2*k+1, j] = b; bub[2*k+1] = e["limit"]
    c = np.r_[np.zeros(n), np.array([g["cost"] for g in gens])]
    bounds = [(0.0, 0.0)] + [(None, None)] * (n - 1) + [(g["pmin"], g["pmax"]) for g in gens]
    res = linprog(c, A_ub=aub, b_ub=bub, A_eq=aeq, b_eq=-demand, bounds=bounds, method="highs")
    if not res.success:
        raise RuntimeError("DC-OPF did not converge: " + res.message)
    theta, pg = res.x[:n], res.x[n:]
    flows = [100.0 / e["x"] * (theta[e["from"]] - theta[e["to"]]) for e in edges]
    return {"theta": theta, "pg": pg, "flows": np.asarray(flows), "cost": float(res.fun)}


def train_mlp(case, samples=24):
    rng = np.random.default_rng(701 + case["n"])
    base = case["load"]
    x_rows, y_rows = [], []
    # Supervised examples come from the same reference OPF engine; they are generated scenarios.
    for _ in range(samples):
        demand = base * rng.uniform(0.82, 1.18, case["n"])
        sol = dcopf(case, demand)
        x_rows.append(demand / base)
        y_rows.append(sol["pg"] / demand.sum())
    x = np.asarray(x_rows); y = np.asarray(y_rows)
    width = min(36, max(12, 1200 // case["n"]))
    w1 = rng.normal(0, 0.08, (case["n"], width)); b1 = np.zeros(width)
    output_count = y.shape[-1]
    w2 = rng.normal(0, 0.03, (width, output_count)); b2 = np.zeros(output_count)
    params = [w1, b1, w2, b2]
    m = [np.zeros_like(v) for v in (w1,b1,w2,b2)]; v = [np.zeros_like(q) for q in m]
    for step in range(1, 181):
        h = np.tanh(x @ w1 + b1); pred = h @ w2 + b2
        grad = 2 * (pred-y) / max(1, len(x))
        grads = [x.T @ ((grad @ w2.T) * (1-h*h)), ((grad @ w2.T) * (1-h*h)).sum(axis=0), h.T @ grad, grad.sum(axis=0)]
        for i, g in enumerate(grads):
            m[i] = .9*m[i] + .1*g; v[i] = .999*v[i] + .001*g*g
            upd = (m[i]/(1-.9**step)) / (np.sqrt(v[i]/(1-.999**step))+1e-8)
            params[i][...] -= .012*upd
    return (w1,b1,w2,b2)


def predict(model, demand, base):
    w1,b1,w2,b2 = model
    return np.maximum(0, np.tanh((demand/base) @ w1+b1) @ w2+b2) * demand.sum()


def main(payload):
    n = int(payload.get("busCount", 14))
    if n not in (14,30,57,118,300):
        raise ValueError("Supported demo sizes are 14, 30, 57, 118, and 300 buses")
    case = case_for(n); base = case["load"]
    # Deterministic study variation keeps repeated examples comparable.
    rng = np.random.default_rng(int(payload.get("seed", 2026)) + n)
    demand = base * rng.uniform(0.91, 1.09, n)
    started = time.perf_counter()
    ref = dcopf(case, demand)
    model = train_mlp(case, int(payload.get("trainingSamples", 24)))
    pg_ml = predict(model, demand, base)
    # Balance ML dispatch at the lowest marginal-cost unit; disclose any resulting constraint violations.
    slack = int(np.argmin([g["cost"] for g in case["gens"]]))
    pg_ml[slack] += demand.sum() - pg_ml.sum()
    pg_ml = np.maximum(0, pg_ml)
    # Rebalance after clipping without hiding the prediction's operational limitations.
    pg_ml[slack] += demand.sum() - pg_ml.sum()
    bbus = np.zeros((n,n))
    for e in case["edges"]:
        b=100.0/e["x"]; i=e["from"]; j=e["to"]
        bbus[i,i]+=b; bbus[j,j]+=b; bbus[i,j]-=b; bbus[j,i]-=b
    injection = -demand.copy()
    for k,g in enumerate(case["gens"]): injection[g["bus"]] += pg_ml[k]
    keep = list(range(1,n)); theta_ml = np.zeros(n)
    theta_ml[keep] = np.linalg.solve(bbus[np.ix_(keep,keep)], injection[keep])
    flows_ml = np.asarray([100.0/e["x"]*(theta_ml[e["from"]]-theta_ml[e["to"]]) for e in case["edges"]])
    gen_ref_at_bus=np.zeros(n); gen_ml_at_bus=np.zeros(n); gen_limit_at_bus=np.zeros(n)
    generators=[]
    for k,g in enumerate(case["gens"]):
        gen_ref_at_bus[g["bus"]]+=ref["pg"][k]; gen_ml_at_bus[g["bus"]]+=pg_ml[k]; gen_limit_at_bus[g["bus"]]+=g["pmax"]
        generators.append({"id":f"G{k+1:02d}","bus":g["bus"]+1,"costPerMWh":g["cost"],"pminMW":g["pmin"],"pmaxMW":round(g["pmax"],3),"referenceMW":round(float(ref["pg"][k]),3),"mlpMW":round(float(pg_ml[k]),3),"mlpOverLimitMW":round(float(max(0,pg_ml[k]-g["pmax"])),3)})
    bus_rows=[]
    for i in range(n):
        bus_rows.append({"bus":i+1,"loadMW":round(float(demand[i]),3),"generationRefMW":round(float(gen_ref_at_bus[i]),3),"generationMlpMW":round(float(gen_ml_at_bus[i]),3),"generationLimitMW":round(float(gen_limit_at_bus[i]),3),"angleRefDeg":round(float(np.degrees(ref["theta"][i])),4),"angleMlpDeg":round(float(np.degrees(theta_ml[i])),4),"netRefMW":round(float(gen_ref_at_bus[i]-demand[i]),3),"netMlpMW":round(float(gen_ml_at_bus[i]-demand[i]),3)})
    branches=[]
    for e,fr,fm in zip(case["edges"],ref["flows"],flows_ml):
        branches.append({"id":e["id"],"fromBus":e["from"]+1,"toBus":e["to"]+1,"limitMW":round(e["limit"],2),"flowRefMW":round(float(fr),3),"flowMlpMW":round(float(fm),3),"utilizationRefPct":round(float(abs(fr)/e["limit"]*100),2),"utilizationMlpPct":round(float(abs(fm)/e["limit"]*100),2)})
    mae=float(np.mean(np.abs(pg_ml-ref["pg"])))
    max_over=max([max(0,abs(f)-e["limit"]) for f,e in zip(flows_ml,case["edges"])]+[0])
    gen_violations=sum(1 for k,g in enumerate(case["gens"]) if pg_ml[k]>g["pmax"]+0.01 or pg_ml[k]<g["pmin"]-0.01)
    max_gen_over=max([max(0,pg_ml[k]-g["pmax"]) for k,g in enumerate(case["gens"])] + [0])
    return {"case":{"name":f"Synthetic {n}-bus mesh","busCount":n,"generatorCount":len(case["gens"]),"branchCount":len(case["edges"]),"source":"GridBench deterministic synthetic topology"},"provenance":{"status":"DEMO · NOT SOLVER-VALIDATED","solver":"SciPy HiGHS linear program","formulation":"DC-OPF (linear active-power approximation)","mlp":"One-hidden-layer tanh MLP trained on generated DC-OPF scenarios","mlpFeasibility":"MLP estimate is balanced for total demand but not constrained by generator or branch limits","licensedPowerFactory":False,"officialTestCase":False},"summary":{"referenceCost":round(ref["cost"],2),"mlpEstimatedCost":round(float(sum(g["cost"]*pg_ml[k] for k,g in enumerate(case["gens"]))),2),"dispatchMaeMW":round(mae,3),"referenceMaxLineUtilizationPct":round(max(b["utilizationRefPct"] for b in branches),2),"mlpOverloadedBranches":sum(1 for b in branches if b["utilizationMlpPct"]>100),"mlpMaxOverloadMW":round(float(max_over),3),"mlpGeneratorLimitViolations":gen_violations,"mlpMaxGeneratorOverMW":round(float(max_gen_over),3),"solveSeconds":round(time.perf_counter()-started,3)},"buses":bus_rows,"branches":branches,"generators":generators}

if __name__ == "__main__":
    try:
        data=json.load(sys.stdin)
        print(json.dumps(main(data), separators=(",",":")))
    except Exception as exc:
        print(json.dumps({"error":str(exc)}), file=sys.stderr)
        sys.exit(1)
