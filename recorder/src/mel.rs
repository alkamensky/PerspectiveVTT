// Modified from tinyasr src/fbank.rs (Apache 2.0). Hamming window, 8 kHz ceiling and complete frames for WeSpeaker.
pub const BINS: usize = 80;
const LEN: usize = 400;
const SHIFT: usize = 160;
const FFT: usize = 512;

struct Mel {
    first: usize,
    w: Vec<f32>,
}

pub struct Fbank {
    window: Vec<f32>,
    mel: Vec<Mel>,
    tw: Vec<(f32, f32)>,
}

fn mel_scale(f: f64) -> f64 {
    1127.0 * (1.0 + f / 700.0).ln()
}

impl Fbank {
    pub fn new() -> Fbank {
        let window = (0..LEN)
            .map(|i| {
                (0.54 - 0.46 * (2.0 * core::f64::consts::PI * i as f64 / (LEN - 1) as f64).cos())
                    as f32
            })
            .collect();
        let (lo, hi) = (mel_scale(20.0), mel_scale(8000.0));
        let delta = (hi - lo) / (BINS + 1) as f64;
        let mel = (0..BINS)
            .map(|b| {
                let (l, c, r) = (
                    lo + b as f64 * delta,
                    lo + (b + 1) as f64 * delta,
                    lo + (b + 2) as f64 * delta,
                );
                let mut first = usize::MAX;
                let mut w = Vec::new();
                for i in 0..FFT / 2 {
                    let m = mel_scale(i as f64 * 16000.0 / FFT as f64);
                    if m > l && m < r {
                        if first == usize::MAX {
                            first = i;
                        }
                        w.push(if m <= c {
                            (m - l) / (c - l)
                        } else {
                            (r - m) / (r - c)
                        } as f32);
                    }
                }
                Mel { first, w }
            })
            .collect();
        let tw = (0..FFT / 2)
            .map(|k| {
                let a = -2.0 * core::f64::consts::PI * k as f64 / FFT as f64;
                (a.cos() as f32, a.sin() as f32)
            })
            .collect();
        Fbank { window, mel, tw }
    }

    pub fn frame(&self, x: &[f32], off: usize, i: usize, out: &mut [f32]) {
        let mut w = [0f32; LEN];
        let start = off + i * SHIFT;
        w.copy_from_slice(&x[start..start + LEN]);
        let mean = w.iter().sum::<f32>() / LEN as f32;
        w.iter_mut().for_each(|v| *v -= mean);
        for j in (1..LEN).rev() {
            w[j] -= 0.97 * w[j - 1];
        }
        w[0] -= 0.97 * w[0];
        // Real 512-point FFT via 256-point complex FFT: pack even samples in re, odd samples in im.
        const H: usize = FFT / 2;
        let mut re = [0f32; H];
        let mut im = [0f32; H];
        for k in 0..LEN / 2 {
            re[k] = w[2 * k] * self.window[2 * k];
            im[k] = w[2 * k + 1] * self.window[2 * k + 1];
        }
        self.fft_half(&mut re, &mut im);
        let mut pow = [0f32; H];
        let x0 = re[0] + im[0];
        pow[0] = x0 * x0;
        for k in 1..H / 2 {
            let nk = H - k;
            let (zr, zi) = (re[k], im[k]);
            let (znr, zni) = (re[nk], im[nk]);
            let (er, ei) = (0.5 * (zr + znr), 0.5 * (zi - zni));
            let (or, oi) = (0.5 * (zi + zni), 0.5 * (znr - zr));
            let (c, s) = self.tw[k];
            let (tr, ti) = (or * c - oi * s, or * s + oi * c);
            let (ar, ai) = (er + tr, ei + ti);
            let (br, bi) = (er - tr, ti - ei);
            pow[k] = ar * ar + ai * ai;
            pow[nk] = br * br + bi * bi;
        }
        let q = H / 2;
        pow[q] = re[q] * re[q] + im[q] * im[q];
        for (o, m) in out.iter_mut().zip(&self.mel) {
            let e: f32 = m.w.iter().zip(&pow[m.first..]).map(|(a, b)| a * b).sum();
            *o = e.max(f32::EPSILON).ln();
        }
    }

    /// In-place radix-2 FFT of length FFT / 2 (256), reusing even-indexed twiddles from `self.tw`.
    fn fft_half(&self, re: &mut [f32; FFT / 2], im: &mut [f32; FFT / 2]) {
        const H: usize = FFT / 2;
        let mut j = 0;
        for i in 1..H {
            let mut bit = H >> 1;
            while j & bit != 0 {
                j ^= bit;
                bit >>= 1;
            }
            j |= bit;
            if i < j {
                re.swap(i, j);
                im.swap(i, j);
            }
        }
        let mut len = 2;
        while len <= H {
            let step = FFT / len;
            for s in (0..H).step_by(len) {
                for k in 0..len / 2 {
                    let (c, d) = self.tw[k * step];
                    let (a, b) = (s + k, s + k + len / 2);
                    let (xr, xi) = (re[b] * c - im[b] * d, re[b] * d + im[b] * c);
                    re[b] = re[a] - xr;
                    im[b] = im[a] - xi;
                    re[a] += xr;
                    im[a] += xi;
                }
            }
            len <<= 1;
        }
    }
}
