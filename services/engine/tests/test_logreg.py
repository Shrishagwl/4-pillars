import pytest
from test_bayes import METER, MODEL, NETWORK, POWER, TAMPER, TRAINING
from test_pipeline import NOW, TOPOLOGY, power_outage_on
from test_rules import clues

from engine.contracts import Cause
from engine.logreg import LogisticRegression, inputs
from engine.pipeline import assess

LR = LogisticRegression.fit(TRAINING, l2=1.0)


@pytest.mark.parametrize(
    ("example", "cause"),
    [(POWER, Cause.POWER), (NETWORK, Cause.NETWORK), (METER, Cause.METER_FAULT),
     (TAMPER, Cause.TAMPER)],
)  # fmt: skip
def test_model_recognises_what_it_was_trained_on(example, cause):
    result = LR.score(example)
    assert result.cause is cause
    assert result.confidence > 0.8
    assert result.rule == "logistic-regression"
    assert sum(result.probabilities.values()) == pytest.approx(1.0)


def test_it_is_not_certain_where_naive_bayes_is():
    # Each training cause differs from the others in several clues that all say the same thing.
    # Naive Bayes counts every one of them and ends up practically certain; the L2 penalty
    # keeps logistic regression from doing that.
    assert MODEL.score(POWER).confidence > 0.999
    assert LR.score(POWER).confidence < 0.99


def test_a_stronger_penalty_means_less_confidence():
    loose = LogisticRegression.fit(TRAINING, l2=0.01)
    tight = LogisticRegression.fit(TRAINING, l2=10.0)
    assert (
        tight.score(POWER).confidence < LR.score(POWER).confidence < loose.score(POWER).confidence
    )


def test_unchecked_clues_are_left_out():
    assert not any(name.startswith("location=") for name in inputs(clues(outage_share=0.0)))
    assert not any(name.startswith("outage=") for name in inputs(clues()))
    assert "location=moved" in inputs(TAMPER)


def test_l2_is_picked_on_separate_examples():
    model = LogisticRegression.fit_l2(TRAINING, TRAINING, grid=(0.01, 100.0))
    assert model.l2 == 0.01  # the calibration set is the training set here, so less penalty wins
    with pytest.raises(ValueError, match="calibration"):
        LogisticRegression.fit_l2(TRAINING, [])


def test_reasons_name_the_clues_that_decided_it():
    result = LR.score(TAMPER)
    assert any("the SIM has moved" in reason for reason in result.reasons)
    assert all("more likely with tampering than" in reason for reason in result.reasons)


def test_model_survives_saving_and_loading(tmp_path):
    path = tmp_path / "model.json"
    LR.save(path)
    loaded = LogisticRegression.load(path)
    for example in (POWER, NETWORK, METER, TAMPER):
        assert loaded.probabilities(example) == pytest.approx(LR.probabilities(example), abs=1e-5)


def test_training_on_nothing_is_an_error():
    with pytest.raises(ValueError, match="zero examples"):
        LogisticRegression.fit([])


def test_model_plugs_into_the_pipeline():
    [assessment] = assess(power_outage_on("T5"), TOPOLOGY, NOW, scorer=LR.score)
    assert assessment.result.cause is Cause.POWER


def test_the_engine_ships_a_v4_model_and_loads_it_with_scorer_v4():
    from engine.config import Settings
    from engine.main import BUNDLED_V4, scorer_from_settings

    assert BUNDLED_V4.is_file()
    score = scorer_from_settings(Settings(scorer="v4"))
    [assessment] = assess(power_outage_on("T5"), TOPOLOGY, NOW, scorer=score)
    assert assessment.result.cause is Cause.POWER
    assert assessment.result.rule == "logistic-regression"
