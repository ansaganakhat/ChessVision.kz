"""Offline, post-game Stockfish review of a ChessVision PGN.

Usage:
  python -m engine.analyze --pgn session.pgn --stockfish "C:/stockfish/stockfish.exe"

This is a deliberately simple, documented heuristic and does not reproduce
Chess.com's proprietary accuracy or move-classification methodology.
"""
import argparse
import json
import math
from pathlib import Path
import chess
import chess.pgn
import chess.engine


def classify(loss: int) -> str:
    if loss <= 10: return 'Best'
    if loss <= 35: return 'Excellent'
    if loss <= 80: return 'Good'
    if loss <= 160: return 'Inaccuracy'
    if loss <= 300: return 'Mistake'
    return 'Blunder'


def analyse(pgn_path: str, stockfish_path: str, depth: int = 12) -> dict:
    with open(pgn_path, encoding='utf-8-sig') as stream:
        game = chess.pgn.read_game(stream)
    if game is None: raise ValueError('PGN file contains no game')
    if game.errors: raise ValueError('Invalid PGN: ' + str(game.errors[0]))
    board = game.board()
    turns = game.mainline_moves()
    results=[]
    grades={'w':[], 'b':[]}
    with chess.engine.SimpleEngine.popen_uci(stockfish_path) as engine:
        for index, move in enumerate(turns):
            mover=board.turn
            if move not in board.legal_moves:
                raise ValueError('Illegal move in PGN: ' + move.uci())
            before=engine.analyse(board, chess.engine.Limit(depth=depth))['score']
            san=board.san(move)
            board.push(move)
            after=engine.analyse(board, chess.engine.Limit(depth=depth))['score']
            pre_score=before.pov(mover).score(mate_score=100000)
            post_score=after.pov(mover).score(mate_score=100000)
            white_score=after.pov(chess.WHITE).score(mate_score=100000)
            if pre_score is None or post_score is None or white_score is None:
                raise ValueError('Stockfish returned no numeric score')
            loss=max(0,int(pre_score-post_score))
            # An original display-only accuracy heuristic, not a chess.com value.
            accuracy=round(100*math.exp(-min(loss,2000)/180),1)
            grades['w' if mover else 'b'].append(accuracy)
            results.append({'ply':index+1,'san':san,'uci':move.uci(),
                            'side':'white' if mover else 'black',
                            'white_eval_cp':int(white_score),
                            'loss_cp':loss,'accuracy':accuracy,
                            'classification':classify(loss)})
    def mean(values): return round(sum(values)/len(values),1) if values else None
    return {'schema_version':1,'game_result':game.headers.get('Result','*'),
            'analysis_depth':depth,'method':'ChessVision heuristic: 100*exp(-centipawn_loss/180)',
            'white_accuracy':mean(grades['w']), 'black_accuracy':mean(grades['b']),
            'moves':results}


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--pgn',required=True)
    parser.add_argument('--stockfish',required=True,help='Path to installed Stockfish executable')
    parser.add_argument('--depth',type=int,default=12)
    parser.add_argument('--output',default='analysis.json')
    args=parser.parse_args()
    if args.depth < 1 or args.depth > 30: parser.error('--depth must be between 1 and 30')
    report=analyse(args.pgn,args.stockfish,args.depth)
    Path(args.output).write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(f'Analysed {len(report["moves"])} half-moves -> {args.output}')

if __name__=='__main__':main()
