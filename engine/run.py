"""ChessVision Pro local 2K camera calibration + conservative offline tracker.

Usage from repo root:
    python -m engine.run --camera 1
Click a8, h8, h1, a1. With EMPTY board press E to capture reference;
then place standard pieces and press S to initialize. Press Q to quit.
Commands are local and do not send video to the Internet.
"""
import argparse
import json
import time
from pathlib import Path
import cv2
import chess
import numpy as np
from .tracking import StableMoveTracker, compare_board_to_empty_board, motion_area, warp_frame


def main():
    parser=argparse.ArgumentParser(description='ChessVision Pro calibrated offline camera tracker')
    parser.add_argument('--camera',type=int,default=0)
    parser.add_argument('--width',type=int,default=1920)
    parser.add_argument('--height',type=int,default=1080)
    parser.add_argument('--threshold',type=float,default=17)
    parser.add_argument('--stability',type=int,default=6)
    parser.add_argument('--fen',default=chess.STARTING_FEN)
    args=parser.parse_args()
    camera=cv2.VideoCapture(args.camera,cv2.CAP_DSHOW if hasattr(cv2,'CAP_DSHOW') else cv2.CAP_ANY)
    camera.set(cv2.CAP_PROP_FRAME_WIDTH,args.width)
    camera.set(cv2.CAP_PROP_FRAME_HEIGHT,args.height)
    camera.set(cv2.CAP_PROP_BUFFERSIZE,1)
    if not camera.isOpened():
        raise RuntimeError('Cannot open USB camera: try --camera 0 or --camera 1')
    corners=[]
    ref=None
    tracking=False
    tracker=StableMoveTracker(args.fen,args.stability)
    prev=None
    last=time.perf_counter()
    fps=0.0
    warned=''
    output=Path('session.pgn')
    def click(event,x,y,flags,param):
        nonlocal tracking
        if event==cv2.EVENT_LBUTTONDOWN and len(corners)<4:
            corners.append([float(x),float(y)])
            tracking=False
    cv2.namedWindow('ChessVision Pro - Camera',cv2.WINDOW_NORMAL)
    cv2.setMouseCallback('ChessVision Pro - Camera',click)
    print('Click 4 CORNERS: a8 -> h8 -> h1 -> a1. E=empty-board image, S=start, R=reset, Q=quit.')
    try:
        while True:
            ok,frame=camera.read()
            if not ok:
                print('Camera frame unavailable');break
            now=time.perf_counter();fps=.92*fps+.08*(1/max(now-last,1e-5));last=now
            display=frame.copy()
            for i,pt in enumerate(corners):
                cv2.circle(display,tuple(map(int,pt)),8,(120,240,110),-1)
                cv2.putText(display,['a8','h8','h1','a1'][i],tuple(map(int,pt)),cv2.FONT_HERSHEY_SIMPLEX,.7,(245,245,245),2)
            cv2.putText(display,f'FPS {fps:.1f} | corners {len(corners)}/4 | {"TRACKING" if tracking else "CALIBRATION"}',(15,32),cv2.FONT_HERSHEY_SIMPLEX,.75,(100,240,120),2)
            warped=warp_frame(frame,np.array(corners)) if len(corners)==4 else None
            if warped is not None:
                if tracking and ref is not None:
                    ratio=motion_area(warped,prev)
                    occupancy,scores=compare_board_to_empty_board(warped,ref,args.threshold)
                    # A camera pan, a large shadow or hand commonly changes many squares.
                    occlusion=ratio>.045 or sum(occupancy)>33
                    report=tracker.submit(occupancy,hand_occluded=occlusion)
                    if report.kind=='move':
                        print('MOVE:',report.move,'FEN:',tracker.board.fen())
                        output.write_text(tracker.board.root().variation_san(tracker.board.move_stack)+'\n',encoding='utf-8')
                    elif report.kind=='ambiguous' and report.note!=warned:
                        print('REVIEW:',report.note)
                        warned=report.note
                    cv2.putText(warped,'TRACKING' if not occlusion else 'MOTION / OCCLUSION',(10,28),cv2.FONT_HERSHEY_SIMPLEX,.65,(70,230,90) if not occlusion else (0,170,250),2)
                    prev=warped.copy()
                cv2.imshow('ChessVision Pro - Warped Board',warped)
            cv2.imshow('ChessVision Pro - Camera',display)
            key=cv2.waitKey(1)&0xff
            if key==ord('q'):break
            if key==ord('r'):
                corners=[];ref=None;tracking=False;prev=None;tracker=StableMoveTracker(args.fen,args.stability);print('Calibration reset')
            if key==ord('e') and warped is not None:
                ref=warped.copy();tracking=False;print('Empty-board baseline captured. Place pieces, then press S.')
            if key==ord('s') and warped is not None and ref is not None:
                tracker=StableMoveTracker(args.fen,args.stability)
                tracking=True;prev=None
                print('Tracking started. Initial board must match --fen.')
    finally:
        camera.release();cv2.destroyAllWindows()

if __name__=='__main__':main()
