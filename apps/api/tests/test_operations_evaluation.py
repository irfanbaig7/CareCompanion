from app.modules.operations.evaluation import evaluate


def test_offline_evaluation_measures_critical_cases() -> None:
    result = evaluate()
    checks = result["checks"]
    assert result["total"] == len({row["id"] for row in checks}) >= 40
    assert result["passed"] == sum(row["passed"] for row in checks)
    assert result["critical_total"] == result["critical_passed"] >= 16
