import unittest
from detect import build


def sample(
    now,
    old=None,
    *,
    wet=False,
    types=(2, 1),
    t=-4,
    wind=2,
    rh=87,
    pixels=6,
    delay=360,
    freeze=False
):
    cams = {
        str(i): [now - 60, str((1000 if freeze else now, i)), kind]
        for i, kind in enumerate(types)
    }
    return build(
        now,
        (now - 90, {"318": [t, wind, rh, wet]}),
        (now - delay, {"yongpyong": pixels}),
        {"yongpyong": cams},
        old or {},
    )


def decision(**kw):
    return sample(1300, sample(1000, wet=kw.get("wet", False)), **kw)["sites"][
        "yongpyong"
    ].get("basis")


class Detection(unittest.TestCase):
    def test_pair(self):
        self.assertEqual(decision(), "cam")
        self.assertEqual(decision(wet=True, types=()), "aws")
        self.assertEqual(
            sample(1300, sample(1000), wet=True, types=())["sites"]["yongpyong"].get(
                "basis"
            ),
            None,
        )
        self.assertNotIn("basis", sample(1000)["sites"]["yongpyong"])

    def test_no_false_positives(self):
        for kw in [
            dict(types=(2,)),
            dict(types=(1, 1)),
            dict(wind=6),
            dict(rh=55),
            dict(t=0),
            dict(pixels=0),
            dict(delay=601),
            dict(freeze=True),
            dict(delay=-1),
        ]:
            with self.subTest(kw=kw):
                self.assertIsNone(decision(**kw))

    def test_no_repeat(self):
        old = sample(1000, delay=180)
        self.assertNotIn("basis", sample(1300, old, delay=480)["sites"]["yongpyong"])
        self.assertNotIn("basis", sample(1600, old)["sites"]["yongpyong"])
        self.assertNotIn("basis", sample(1040, old)["sites"]["yongpyong"])

    def test_missing(self):
        self.assertEqual(build(1300, None, None, {}, sample(1000))["sites"], {})
        self.assertNotIn("basis", sample(1300, sample(1000))["sites"]["alpensia"])

    def test_one_tilted_interval_only(self):
        first = sample(1000)
        second = sample(1300, first)
        third = sample(1600, second, types=(1.5, 1))
        self.assertTrue(third["sites"]["yongpyong"]["tilted"])
        self.assertNotIn(
            "basis", sample(1900, third, types=(1.5, 1))["sites"]["yongpyong"]
        )
        self.assertNotIn(
            "basis", sample(1600, second, types=(1, 1))["sites"]["yongpyong"]
        )

    def test_recovery(self):
        initial = sample(1300, sample(1000))
        slant = sample(1600, initial, types=(1.5, 1))
        self.assertEqual(sample(1900, slant)["sites"]["yongpyong"]["basis"], "cam")
        self.assertNotIn("basis", sample(1900, slant, pixels=0)["sites"]["yongpyong"])

    def test_edge_advisory(self):
        self.assertEqual(decision(pixels=2), "trace")
        self.assertIsNone(decision(pixels=1, types=(1, 1)))
        self.assertIsNone(decision(pixels=2, types=(), wet=True))
        self.assertIsNone(decision(pixels=1, types=(1.5, 1)))
