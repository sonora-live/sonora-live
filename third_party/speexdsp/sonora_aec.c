/* Sonora Live: the SpeexDSP MDF echo canceller (linear, full band) for an AudioWorklet.
 *
 * One state for C microphone channels against one reference (what the speakers play), frames of `frame` samples.
 * Samples are floats in -1..1 at the API (scaled to Speex's ±32767 inside).
 *
 * Linear only: what is taken out of the microphone is what the filter makes of the reference, nothing else. That spares
 * the piano played here as long as the filter has learned the echo and not the piano, which it does learn when both
 * play the same notes at the same time; aec_hold() is there to prevent that (who plays is decided in
 * src/media/aec-core.ts, from aec_levels()). No residual echo suppressor: that is what ducks the near-end
 * piano in speech-oriented echo cancelling (measured on piano, Speex's own removed only 1.5 dB more echo while
 * altering the near end, and delayed it by a frame: tools/aec-eval.mjs).
 */
#include "config.h"
#include "speex/speex_echo.h"
#include "fftwrap.h"
#include <string.h>

/* in mdf.c */
void speex_echo_hold(SpeexEchoState *st, int hold);
void speex_echo_try(SpeexEchoState *st);
void speex_echo_swap(SpeexEchoState *st);
void speex_echo_louder(SpeexEchoState *st, float louder);
void speex_echo_empty(SpeexEchoState *st);
const float *speex_echo_levels(SpeexEchoState *st);
const float *speex_echo_near(SpeexEchoState *st);
const float *speex_echo_far(SpeexEchoState *st);
extern double cos(double);

#define ARENA_BYTES (8 << 20)
static unsigned char arena[ARENA_BYTES] __attribute__((aligned(16)));
static unsigned long used = 0;

void *sonora_calloc(unsigned long size) {
  unsigned long at = (used + 15) & ~15UL;
  if (at + size > ARENA_BYTES) __builtin_trap();
  used = at + size;
  memset(arena + at, 0, size);
  return arena + at;
}

void *memcpy(void *d, const void *s, size_t n) {
  unsigned char *a = d;
  const unsigned char *b = s;
  while (n--) *a++ = *b++;
  return d;
}
void *memmove(void *d, const void *s, size_t n) {
  unsigned char *a = d;
  const unsigned char *b = s;
  if (a < b)
    while (n--) *a++ = *b++;
  else {
    a += n;
    b += n;
    while (n--) *--a = *--b;
  }
  return d;
}
void *memset(void *d, int c, size_t n) {
  unsigned char *a = d;
  while (n--) *a++ = (unsigned char)c;
  return d;
}

static SpeexEchoState *st = 0;
static int frame = 0, channels = 1;
/* interleaved, in Speex's scale */
static float mic[2 * 1024], ref[1024], out[2 * 1024];
/* the caller's buffers, planar (channel after channel), in -1..1 */
static float io_mic[2 * 1024], io_ref[1024], io_out[2 * 1024];

/* aec_levels(): the seven numbers of speex_echo_levels(), then the power in each band of the microphone (all its channels
 * together: on an audio interface it may be on the right one alone), then of the reference, over the last two frames.
 * The bands: about 190 Hz each at the bottom (at 48 kHz), wider and wider above. */
#define BANDS 13
static const int edge[BANDS + 1] = {1, 2, 3, 4, 5, 7, 9, 12, 16, 21, 28, 37, 49, 65};
static float levels[7 + 2 * BANDS];
/* the microphone's last two frames, their window, and room to work */
static float last[2][2 * 1024], hann[2 * 1024], wave[2 * 1024], spec[2 * 1024];
static void *fft;

/* New state (drops the previous one). frame_size: samples per frame (≤1024); tail: filter length in samples. */
int aec_init(int frame_size, int tail, int nmic, int rate) {
  if (frame_size <= 0 || frame_size > 1024 || nmic < 1 || nmic > 2) return 0;
  used = 0;
  frame = frame_size;
  channels = nmic;
  st = speex_echo_state_init_mc(frame_size, tail, nmic, 1);
  speex_echo_ctl(st, SPEEX_ECHO_SET_SAMPLING_RATE, &rate);
  fft = spx_fft_init(2 * frame);
  for (int i = 0; i < 2 * frame; i++) {
    hann[i] = .5 - .5 * cos(6.283185307179586 * i / (2 * frame));
    last[0][i] = last[1][i] = 0;
  }
  return 1;
}

float *aec_mic(void) { return io_mic; }
float *aec_ref(void) { return io_ref; }
float *aec_out(void) { return io_out; }
float *aec_levels(void) { return levels; }

/* 1: hold the filter in use as it is. 0: let it learn. 2: let it learn, but not from what was heard during the hold. */
void aec_hold(int hold) {
  if (st) speex_echo_hold(st, hold);
}

/* Put a copy of the filter that learns freely on trial: aec_levels() says what it would leave of the microphone. */
void aec_try(void) {
  if (st) speex_echo_try(st);
}

/* Use the one on trial from now on; the one it replaces is on trial. */
void aec_swap(void) {
  if (st) speex_echo_swap(st);
}

/* The echo is this much louder than the filter in use has it. */
void aec_louder(float louder) {
  if (st) speex_echo_louder(st, louder);
}

/* Nothing is left of the echo that the filter in use has: it takes nothing out from now on. */
void aec_empty(void) {
  if (st) speex_echo_empty(st);
}

/* Both spectra through the same window (without one, a loud low note shows in every band): the microphone's before
 * its FFT, the reference's in the spectrum the filter has anyway (a Hann window is three terms there). Scaled so that
 * a steady sound's bands add up to its energy in one frame. */
static void measure(void) {
  const int size = 2 * frame;
  const float scale = 8.f * size / 3.f;
  const float *in = speex_echo_near(st), *X = speex_echo_far(st), *e = speex_echo_levels(st);
  float *near = levels + 7, *far = levels + 7 + BANDS;
  int i, b, c;
  for (i = 0; i < 7; i++) levels[i] = e[i];
  /* packed: the constant term, then real and imaginary parts, then the highest term (neither end is used alone) */
  for (b = 0; b < BANDS; b++) near[b] = 0;
  for (c = 0; c < channels; c++) {
    float *l = last[c];
    for (i = 0; i < frame; i++) {
      l[i] = l[i + frame];
      l[i + frame] = in[c * frame + i];
    }
    for (i = 0; i < size; i++) wave[i] = l[i] * hann[i];
    spx_fft(fft, wave, spec);
    for (b = 0; b < BANDS; b++) {
      float n = 0;
      for (i = edge[b]; i < edge[b + 1] && i < frame; i++)
        n += spec[2 * i - 1] * spec[2 * i - 1] + spec[2 * i] * spec[2 * i];
      near[b] += n * scale;
    }
  }
  for (b = 0; b < BANDS; b++) {
    float f = 0;
    for (i = edge[b]; i < edge[b + 1] && i < frame; i++) {
      const float *x = X + 2 * i - 1;
      const float re = .5f * x[0] - .25f * ((i > 1 ? x[-2] : X[0]) + (i < frame - 1 ? x[2] : X[size - 1]));
      const float im = .5f * x[1] - .25f * ((i > 1 ? x[-1] : 0) + (i < frame - 1 ? x[3] : 0));
      f += re * re + im * im;
    }
    far[b] = f * scale;
  }
}

/* One frame: io_mic and io_ref in, io_out out. */
void aec_process(void) {
  int i, c;
  for (i = 0; i < frame; i++) {
    ref[i] = io_ref[i] * 32767.f;
    for (c = 0; c < channels; c++) mic[i * channels + c] = io_mic[c * frame + i] * 32767.f;
  }
  speex_echo_cancellation(st, mic, ref, out);
  measure();
  for (i = 0; i < frame; i++)
    for (c = 0; c < channels; c++) io_out[c * frame + i] = out[i * channels + c] * (1.f / 32767.f);
}

/* Forget what was learned (the echo path changed completely: another output or microphone). */
void aec_reset(void) {
  if (st) speex_echo_state_reset(st);
}
