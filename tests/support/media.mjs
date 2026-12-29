// Makes the videos that the older browser tests expect in /tmp (needs ffmpeg): node tests/support/media.mjs
import { execFileSync } from 'node:child_process';
const make = (name, picture) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', picture, '-f', 'lavfi', '-i', 'sine=440:d=5', '-t', '5', '-c:v', 'libx264', '-crf', '4', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '/tmp/' + name]);
const subject = 'color=c=0x00ff00:s=320x180:r=30:d=5,drawbox=x=110:y=40:w=80:h=88:color=red:t=fill'; // red on a green screen
make('ai-green-screen.mp4', subject); make('ai-motion-source.mp4', subject); make('ai-layout-portrait.mp4', 'color=c=0x203040:s=640x1138:r=30:d=5');
