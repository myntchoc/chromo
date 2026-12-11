import unittest

from evaluate_fidelity import WEIGHTS, summarize


def rating(build, score, *, edition="album.one", reviewer="reviewer-1", compatible="yes"):
    return {"edition": edition, "reviewer": reviewer, "browser": "chromium", "viewport": "desktop",
            "build": build, "compatible": compatible, "reason": "Synthetic scoring input.",
            **dict.fromkeys(WEIGHTS, str(score))}


class FidelityTest(unittest.TestCase):
    def test_pairs_matching_observations_and_weights_editions_equally(self):
        rows = [
            rating("old", 70, compatible="no"), rating("new", 90),
            rating("old", 80, reviewer="reviewer-2"), rating("new", 94, reviewer="reviewer-2"),
            rating("old", 65, edition="album.two"), rating("new", 83, edition="album.two"),
            rating("new", 100, edition="unpaired"),
            dict(rating("old", 100, edition="static"), motion=""), rating("new", 100, edition="static"),
        ]
        result = summarize(rows, "old", "new")
        self.assertEqual(result["completeEditions"], 2)
        self.assertEqual(result["incompleteScorePairs"], 2)
        self.assertEqual(result["baseline"]["meanEditionScore"], 70)
        self.assertEqual(result["baseline"]["tiedEditions"], 1)
        self.assertEqual(result["compatibilityEditions"], 3)
        self.assertEqual(result["incompleteCompatibilityPairs"], 1)
        self.assertEqual(result["candidate"]["compatibleEditions"], 3)
        self.assertEqual(result["meanScoreDifference"], 17.5)

    def test_missing_ratings_yield_no_score(self):
        result = summarize([], "old", "new")
        self.assertEqual(result["completeEditions"], 0)
        self.assertIsNone(result["candidate"]["meanEditionScore"])
        self.assertIsNone(result["candidate"]["compatibilityShare"])
        self.assertIsNone(result["meanScoreDifference"])

    def test_rejects_duplicate_and_nonfinite_ratings(self):
        row = rating("old", 70)
        with self.assertRaisesRegex(ValueError, "Duplicate rating"):
            summarize([row, row], "old", "new")
        with self.assertRaisesRegex(ValueError, "between 0 and 100"):
            summarize([dict(row, material="nan")], "old", "new")
