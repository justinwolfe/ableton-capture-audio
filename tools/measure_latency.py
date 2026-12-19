#!/usr/bin/env python3
"""Measure the Latency value Capture Audio needs on this computer.

How to get the two files (all inside Live, no other tools needed):
  1. On an audio track whose input is the interface input you want to measure, put Capture Audio with
     Latency 0, Link Off, To "This track", Launch off. Arm the track.
  2. With the transport running, session-record at least 4 bars of something with clear hits
     (muted strums, taps on the mic, clicks). Stop the recording.
  3. Right after it stops, press "2 bars" on the device (End: Last bar). A second clip appears.
  4. Find both files: Live's recording is in the project's (or Temp Project's) Samples/Recorded folder;
     the capture is in User Library/Samples/Captured Audio. (Clip View > right-click the sample >
     Show in Finder.)

usage: python3 measure_latency.py <live recording.wav> <capture.wav> <bpm> [beats per bar, default 4]

It finds where the captured audio sits in Live's own (latency-compensated) recording. Live's recording starts
on a bar line, and so does every capture, so the distance from the nearest bar line is the error.
Put the printed number into the device's Latency box. Needs numpy (pip3 install numpy).
"""
import struct, sys
import numpy as np


def read_wav(f):
    b = open(f, 'rb').read(); i = 12; fmt = None
    while i < len(b):
        cid = b[i:i + 4]; sz = struct.unpack('<I', b[i + 4:i + 8])[0]
        if cid == b'fmt ': fmt = struct.unpack('<HHIIHH', b[i + 8:i + 24])
        if cid == b'data':
            raw = b[i + 8:i + 8 + sz]; ch = fmt[1]
            if fmt[5] == 24:
                a = np.frombuffer(raw[:len(raw) // (3 * ch) * 3 * ch], np.uint8).reshape(-1, 3).astype(np.int32)
                v = a[:, 0] | (a[:, 1] << 8) | (a[:, 2] << 16); v = np.where(v >= 1 << 23, v - (1 << 24), v)
                x = (v / 2 ** 23).reshape(-1, ch)
            elif fmt[5] == 16:
                x = np.frombuffer(raw, '<i2').reshape(-1, ch) / 32768.
            elif fmt[5] == 32:
                x = np.frombuffer(raw, '<f4').reshape(-1, ch)  # Live and Capture Audio write 32-bit float
            else:
                raise ValueError('unsupported WAV format')
            return x.mean(axis=1).astype(float), fmt[2]
        i += 8 + sz + (sz & 1)
    raise ValueError('no data chunk in ' + f)


def highpass(x, sr, hz=3000):  # removes mains hum, which would match at every hum period
    X = np.fft.rfft(x); X[np.fft.rfftfreq(len(x), 1 / sr) < hz] = 0
    return np.fft.irfft(X, len(x))


if len(sys.argv) < 4:
    print(__doc__); sys.exit(1)
rec, sr = read_wav(sys.argv[1]); cap, sr2 = read_wav(sys.argv[2])
bpm = float(sys.argv[3]); bpb = float(sys.argv[4]) if len(sys.argv) > 4 else 4
if sr != sr2: sys.exit('sample rates differ (%d vs %d)' % (sr, sr2))
r, c = highpass(rec, sr), highpass(cap, sr)
seg = c[: min(len(c), sr * 4)]                       # first few seconds of the capture
n = 1 << int(np.ceil(np.log2(len(r) + len(seg))))
xc = np.fft.irfft(np.fft.rfft(r, n) * np.conj(np.fft.rfft(seg, n)), n)[: len(r) - len(seg) + 1]
pos = int(np.argmax(xc))                              # where the capture starts inside the recording
norm = np.sqrt(np.dot(seg, seg) * np.dot(r[pos:pos + len(seg)], r[pos:pos + len(seg)])) or 1
bar = sr * 60 / bpm * bpb
dev = pos - round(pos / bar) * bar                    # distance from the nearest bar line, in samples
ms = -dev / sr * 1000
print('match quality %.2f (above 0.5 is trustworthy)' % (xc[pos] / norm))
print('capture is %.0f samples %s Live\'s recording' % (abs(dev), 'later than' if dev < 0 else 'earlier than'))
print('=> set Latency to %.2f ms (add this to whatever Latency was set while capturing)' % ms)
