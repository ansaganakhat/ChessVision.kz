"""Run with python -m unittest engine.test_tracking -v"""
import unittest
import chess
from .tracking import StableMoveTracker, candidate_moves, occupancy_from_board

class TestMoveMatching(unittest.TestCase):
    def test_initial_board_occupancy(self):
        s=occupancy_from_board(chess.Board())
        self.assertEqual(sum(s),32)
        self.assertEqual(s[:8],(1,)*8)
        self.assertEqual(s[24:40],(0,)*16)
    def test_e4_then_e5(self):
        tracker=StableMoveTracker(stability=3)
        b=chess.Board()
        for uci in ['e2e4','e7e5']:
            b.push_uci(uci)
            obs=occupancy_from_board(b)
            self.assertEqual(tracker.submit(obs).kind,'unstable')
            self.assertEqual(tracker.submit(obs).kind,'unstable')
            out=tracker.submit(obs)
            self.assertEqual(out.kind,'move')
            self.assertEqual(out.move,uci)
        self.assertEqual(tracker.board.fen(),b.fen())
    def test_refuse_illegal_occupancy(self):
        tracker=StableMoveTracker(stability=2)
        obs=tuple([0]*64)
        tracker.submit(obs)
        self.assertEqual(tracker.submit(obs).kind,'ambiguous')
        self.assertEqual(tracker.board.fullmove_number,1)
    def test_refuse_unknown_promotion(self):
        b=chess.Board('4k3/P7/8/8/8/8/8/4K3 w - - 0 1')
        b.push_uci('a7a8q')
        possible=candidate_moves(chess.Board('4k3/P7/8/8/8/8/8/4K3 w - - 0 1'),occupancy_from_board(b))
        self.assertEqual(len(possible),4)
if __name__=='__main__':unittest.main()
