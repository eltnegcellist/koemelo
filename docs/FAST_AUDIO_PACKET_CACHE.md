# Fast MP4 candidate reads

Fast-mode candidate extraction may reread overlapping 48 kHz regions. Reuse
the exact compressed AAC packets within one source reader (at most 1 MiB or
1,024 packets, whichever comes first). Do not reuse decoded PCM: each range
has its original decoder preroll, edit-list adjustment, and resampling phase.
The 16 kHz analysis scan, standard mode, fallback formats, and full source
identity verification retain their existing behavior. The cache is not
persisted and cannot cross source files.

## Reproducible check (only synthetic fixtures)

Create local fixtures using standard FFmpeg, for example:

```sh
ffmpeg -f lavfi -i color=s=32x32:r=10 -f lavfi \
  -i sine=frequency=514:sample_rate=44100 -t 37 -c:v libx264 -pix_fmt yuv420p \
  -ac 2 -c:a aac -b:a 96k -movflags +faststart /tmp/tone-44100-stereo.mp4
ffmpeg -f lavfi -i color=s=32x32:r=10 -itsoffset 0.23 -f lavfi \
  -i sine=frequency=849:sample_rate=48000 -t 5 -c:v libx264 -pix_fmt yuv420p \
  -ac 1 -c:a aac -b:a 100k -movflags +faststart /tmp/tone-48000-offset.mp4
```

Start Vite on `127.0.0.1:4437` and a disposable Chrome profile with Chrome
DevTools Protocol port 9547, then run:

```sh
node tests/fast-aac-packet-cache-browser.mjs \
  /tmp/tone-44100-stereo.mp4 /tmp/tone-48000-offset.mp4
```

Override the URLs with `TEST_URL` and `CDP_URL`. The test compares float
samples bit for bit, including overlapping and repeated ranges, out-of-order
reads, a tail read, and revisiting a range after exceeding the entry cap. The
reported count and byte totals cover media reads, excluding container metadata.
Wall-clock timings are illustrative and not assertions. The cache can reduce
I/O but deliberately does not reduce AAC decoder invocations.
