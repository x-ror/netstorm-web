#!/usr/bin/env python3
"""Ship the introduction of the original into the client.

ENGLISHINTRO2X.SMK of movie.exe (640x320, 15 frames a second, 256 colours; original/
NetStorm-intro-movie.zip) becomes an MP4 any browser plays. Its colours are dithered, which no codec
packs well: a light denoiser takes a third off the size and little off the picture. The subtitles,
intro.uk.vtt and intro.en.vtt beside it, are written by hand.

Usage: intro.py <ENGLISHINTRO2X.SMK> <packages/client/public/movie>
"""
import pathlib
import subprocess
import sys

DENOISE = 'hqdn3d=2:1.5:3:3'
QUALITY = '27'
BITRATE = '96k'


def main() -> None:
    source, target = map(pathlib.Path, sys.argv[1:3])
    target.mkdir(parents=True, exist_ok=True)
    out = target / 'intro.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(source), '-vf', DENOISE,
                    '-c:v', 'libx264', '-preset', 'veryslow', '-tune', 'animation', '-crf', QUALITY,
                    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-c:a', 'aac', '-b:a', BITRATE,
                    str(out)], check=True)
    print(out.name, out.stat().st_size)


if __name__ == '__main__':
    main()
