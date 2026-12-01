import json
import unittest

from opf_engine import MODEL_IDS, main, validate_payload


class NeuralOperatorSmokeTest(unittest.TestCase):
    def test_all_models_train_and_emit_balanced_demo_predictions(self):
        result = main({
            "busCount": 14,
            "seed": 37,
            "config": {
                "trainingSamples": 3,
                "seed": 37,
                "selectedModels": list(MODEL_IDS),
                "modelSettings": {
                    model_id: {
                        "epochs": 1,
                        "timeLimitSeconds": 5.0,
                        "hiddenWidth": 8,
                        **({"layers": 2} if model_id == "fno" else {}),
                        **({"latentWidth": 8} if model_id == "deeponet" else {}),
                    }
                    for model_id in MODEL_IDS
                },
            },
        })
        self.assertEqual(set(result["summary"]["modelMetrics"]), set(MODEL_IDS))
        self.assertEqual(len(result["buses"]), 14)
        self.assertGreater(len(result["branches"]), 0)
        self.assertEqual(result["configuration"]["modelSettings"]["fno"]["layers"], 2)
        self.assertEqual(result["configuration"]["modelSettings"]["deeponet"]["latentWidth"], 8)
        json.dumps(result, allow_nan=False)

        generator_buses = {generator["bus"] for generator in result["generators"]}
        for model_id in MODEL_IDS:
            metrics = result["summary"]["modelMetrics"][model_id]
            self.assertEqual(metrics["configuredEpochs"], 1)
            self.assertEqual(metrics["completedEpochs"], 1)
            self.assertGreaterEqual(metrics["trainingSeconds"], 0)
            self.assertGreaterEqual(metrics["validationLoss"], 0)
            for bus in result["buses"]:
                self.assertIn(model_id, bus["predictions"])
                if bus["bus"] not in generator_buses:
                    self.assertEqual(bus["predictions"][model_id]["generationMW"], 0.0)
            total_predicted = sum(generator["predictions"][model_id] for generator in result["generators"])
            total_load = sum(bus["loadMW"] for bus in result["buses"])
            self.assertAlmostEqual(total_predicted, total_load, delta=0.02)

    def test_old_payload_uses_safe_defaults(self):
        config = validate_payload({"busCount": 14, "trainingSamples": 2})
        self.assertEqual(config["trainingSamples"], 2)
        self.assertEqual(config["selectedModels"], list(MODEL_IDS))

    def test_rejects_unsupported_or_out_of_range_input(self):
        with self.assertRaises(ValueError):
            validate_payload({"busCount": 13})
        with self.assertRaises(ValueError):
            validate_payload({"config": {"selectedModels": ["made-up"]}})
        with self.assertRaises(ValueError):
            validate_payload({"config": {"trainingSamples": 0}})


if __name__ == "__main__":
    unittest.main()
