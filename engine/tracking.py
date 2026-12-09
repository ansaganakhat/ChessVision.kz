"""Conservative, chess-rule-constrained occupancy transition matching.

Important: This is a baseline requiring an empty-board reference image. It is not
an AI piece classifier and is not validated for bullet tournaments.
"""
from __future__ import annotations
from collections import Counter, deque
from dataclasses import dataclass
from typing import Optional
import chess
import numpy as np
import cv2

BOARD_SIZE = 800
SQUARE = BOARD_SIZE // 8


def occupancy_from_board(board: chess.Board) -> tuple[int, ...]:
    """Index 0 = a8, 7 = h8, 56 = a1, 63 = h1."""
    return tuple(int(board.piece_at(chess.square(c, 7-r)) is not None)
                 for r in range(8) for c in range(8))


def compare_board_to_empty_board(warped: np.ndarray,
                                 reference: np.ndarray,
                                 threshold: float = 17.0) -> tuple[tuple[int, ...], np.ndarray]:
    """Simple LAB-difference occupancy classifier; calibrate per physical setup.

    A reference image of the completely empty board is REQUIRED. Surface shadows,
    hands, glare and viewpoint drift can cause false positives; use change gating.
    """
    if warped.shape != reference.shape or warped.shape[:2] != (BOARD_SIZE, BOARD_SIZE):
        raise ValueError('Current and empty reference images must be the same 800x800 shape')
    a = cv2.cvtColor(warped, cv2.COLOR_BGR2LAB).astype(np.float32)
    b = cv2.cvtColor(reference, cv2.COLOR_BGR2LAB).astype(np.float32)
    # Central ROI reduces visible grid boundaries and neighboring-piece leakage.
    occupied = []
    scores = []
    for r in range(8):
        for c in range(8):
            y, x = r*SQUARE, c*SQUARE
            crop = np.abs(a[y+20:y+80, x+20:x+80] - b[y+20:y+80, x+20:x+80])
            pixel_difference = np.max(crop, axis=2)
            # 60th percentile is less sensitive to small camera noise.
            score = float(np.percentile(pixel_difference, 60))
            scores.append(score)
            occupied.append(int(score > threshold))
    return tuple(occupied), np.asarray(scores, dtype=np.float32)


def candidate_moves(board: chess.Board, occupancy: tuple[int, ...]) -> list[chess.Move]:
    if len(occupancy) != 64 or any(x not in (0, 1) for x in occupancy):
        raise ValueError('Occupancy must be 64 binary entries')
    result = []
    for move in board.legal_moves:
        following = board.copy(stack=False)
        following.push(move)
        if occupancy_from_board(following) == occupancy:
            result.append(move)
    return result


@dataclass(frozen=True)
class Detection:
    kind: str
    move: Optional[str] = None
    confidence: float = 0.0
    note: str = ''


class StableMoveTracker:
    """Requires N identical, stable observations before confirming a move.

    Promotion identity cannot be inferred from occupancy alone. Such candidates
    are kept ambiguous for manual or a future piece-classifier decision.
    """
    def __init__(self, fen: str = chess.STARTING_FEN, stability: int = 5):
        self.board = chess.Board(fen)
        self.stability = max(2, stability)
        self.recent: deque[tuple[int,...]] = deque(maxlen=self.stability)
        self.last_reported: str = ''

    def submit(self, occupancy: tuple[int,...], hand_occluded: bool = False) -> Detection:
        if hand_occluded:
            self.recent.clear()
            return Detection('occluded', note='Large motion / hand present')
        self.recent.append(occupancy)
        if len(self.recent) < self.stability or len(set(self.recent)) != 1:
            return Detection('unstable')
        current = occupancy_from_board(self.board)
        if occupancy == current:
            self.last_reported = ''
            return Detection('no_change')
        moves = candidate_moves(self.board, occupancy)
        if len(moves) == 1:
            move = moves[0]
            self.board.push(move)
            self.recent.clear()
            self.last_reported = ''
            return Detection('move', move=move.uci(), confidence=1.0, note='Unique legal occupancy transition (not calibrated confidence)')
        # One identical warning per stable ambiguous position; do not mutate board.
        if len(moves) > 1:
            msg = 'Ambiguous legal transition: ' + ', '.join(m.uci() for m in moves)
        else:
            msg = 'Unrecognized position: reset board, check reference image and camera alignment'
        if msg == self.last_reported:
            return Detection('unchanged_warning')
        self.last_reported = msg
        return Detection('ambiguous', note=msg)


def warp_frame(frame: np.ndarray, corners: np.ndarray) -> np.ndarray:
    """Corners in exact order a8, h8, h1, a1, viewed from white's side."""
    pts = np.asarray(corners, dtype=np.float32)
    if pts.shape != (4,2):
        raise ValueError('Four corner coordinates required')
    dest = np.float32([[0,0],[BOARD_SIZE-1,0],[BOARD_SIZE-1,BOARD_SIZE-1],[0,BOARD_SIZE-1]])
    matrix = cv2.getPerspectiveTransform(pts, dest)
    return cv2.warpPerspective(frame, matrix, (BOARD_SIZE, BOARD_SIZE))


def motion_area(current: np.ndarray, previous: np.ndarray | None) -> float:
    """Boardwide movement proxy; a high ratio vetoes classification."""
    if previous is None:
        return 1.0
    gray = cv2.cvtColor(current,cv2.COLOR_BGR2GRAY)
    prior = cv2.cvtColor(previous,cv2.COLOR_BGR2GRAY)
    difference = cv2.absdiff(cv2.GaussianBlur(gray,(7,7),0), cv2.GaussianBlur(prior,(7,7),0))
    return float(np.count_nonzero(difference>17)/difference.size)
