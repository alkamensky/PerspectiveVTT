use crate::{
    win::{self, Source},
    Config, Res, State,
};
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};
struct Wave {
    f: File,
    samples: u64,
    last: u64,
}
impl Wave {
    fn create(p: &Path) -> Res<Self> {
        let mut w = Self {
            f: File::create_new(p)?,
            samples: 0,
            last: 0,
        };
        w.header()?;
        Ok(w)
    }
    fn header(&mut self) -> Res<()> {
        let n = (self.samples * 2) as u32;
        self.f.rewind()?;
        self.f.write_all(b"RIFF")?;
        self.f.write_all(&(n + 36).to_le_bytes())?;
        self.f
            .write_all(b"WAVEfmt \x10\0\0\0\x01\0\x01\0\x80\x3e\0\0\0\x7d\0\0\x02\0\x10\0data")?;
        self.f.write_all(&n.to_le_bytes())?;
        self.f.seek(SeekFrom::End(0))?;
        self.last = self.samples;
        Ok(())
    }
    fn add(&mut self, v: &[i16]) -> Res<()> {
        if self.samples + v.len() as u64 > 2_147_480_000 {
            return Err("Достигнут предел размера WAV. Начни новую запись.".into());
        }
        let bytes = unsafe { std::slice::from_raw_parts(v.as_ptr().cast::<u8>(), v.len() * 2) };
        self.f.write_all(bytes)?;
        self.samples += v.len() as u64;
        if self.samples - self.last >= 16000 {
            self.header()?
        }
        Ok(())
    }
}
impl Drop for Wave {
    fn drop(&mut self) {
        let _ = self.header();
    }
}
pub struct Recording {
    handle: Option<thread::JoinHandle<Result<(), String>>>,
    size: Arc<AtomicU64>,
    pub files: Vec<File>,
    state: State,
    pub pos: u64,
}
impl Recording {
    pub fn start(cfg: &Config, dir: &Path, state: &State) -> Res<Self> {
        let mut tracks = vec![];
        let mut files = vec![];
        if cfg.mic {
            tracks.push((0, "Микрофон.wav"))
        }
        if cfg.call != 0 {
            #[cfg(test)]
            let id = if cfg.call == 99 {
                std::process::id()
            } else {
                panic!("No real applications in unit tests")
            };
            #[cfg(not(test))]
            let id = win::pid(cfg.call);
            if id == 0 {
                return Err(format!("Сначала открой {} для Windows.", cfg.app()).into());
            }
            tracks.push((id, "Звонок.wav"));
        }
        if tracks.is_empty() {
            return Err("Выбери источник звука.".into());
        }
        let paths = tracks.iter().map(|(_, n)| dir.join(n)).collect::<Vec<_>>();
        let size = Arc::new(AtomicU64::new(0));
        let len = size.clone();
        let ui = state.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        let targets = tracks.clone();
        let handle = thread::spawn(move || -> Result<(), String> {
            let run = || -> Res<()> {
                win::init()?;
                let mut inputs = vec![];
                for (pid, _) in &targets {
                    inputs.push(Source::input(*pid)?);
                }
                let mut wav = vec![];
                for p in &paths {
                    wav.push(Wave::create(p)?);
                }
                let mut data = vec![0i16; 32000];
                let start = Instant::now();
                tx.send(())?;
                loop {
                    let wanted = (start.elapsed().as_millis() as u64) * 16;
                    let mut levels = [0.; 2];
                    for (i, (inp, w)) in inputs.iter_mut().zip(wav.iter_mut()).enumerate() {
                        let n = inp.read(&mut data)?;
                        let lag = wanted.saturating_sub(w.samples + n as u64);
                        if lag > 3200 {
                            // Keep a silent or newly reconnected endpoint on the common time axis.
                            let mut pad = lag.saturating_sub(800);
                            while pad > 0 {
                                let k = pad.min(16000);
                                w.add(&[0i16; 16000][..k as usize])?;
                                pad -= k;
                            }
                        }
                        if n > 0 {
                            levels[i] = data[..n]
                                .iter()
                                .map(|x| x.unsigned_abs())
                                .max()
                                .unwrap_or(0) as f32
                                / 32768.;
                            w.add(&data[..n])?;
                        }
                    }
                    let avail = wav.iter().map(|w| w.samples).min().unwrap();
                    len.store(avail, Ordering::Release);
                    if let Ok(mut u) = ui.lock() {
                        u.spent = wanted / 16;
                        for i in 0..2 {
                            u.meters[i] = (u.meters[i] * 0.89).max(levels[i]);
                        }
                        if u.stop {
                            break;
                        }
                    }
                    thread::sleep(Duration::from_millis(16));
                }
                let end = wav.iter().map(|w| w.samples).max().unwrap();
                for w in &mut wav {
                    let pad = end - w.samples;
                    if pad > 0 {
                        w.add(&vec![0; pad as usize])?
                    }
                    w.header()?;
                }
                len.store(end, Ordering::Release);
                Ok(())
            };
            run().map_err(|e| e.to_string())
        });
        let mut rec = Self {
            handle: Some(handle),
            size,
            files: vec![],
            state: state.clone(),
            pos: 0,
        };
        if rx.recv().is_err() {
            rec.join()?;
            return Err("Ошибка подключения звука.".into());
        }
        for (_, name) in tracks {
            let mut f = File::open(dir.join(name))?;
            f.seek(SeekFrom::Start(44))?;
            files.push(f);
        }
        rec.files = files;
        Ok(rec)
    }
    fn join(&mut self) -> Res<()> {
        if let Some(h) = self.handle.take() {
            h.join().map_err(|_| "Ошибка потока записи")??;
        }
        Ok(())
    }
    pub fn next(&mut self) -> Res<Option<Vec<Vec<f32>>>> {
        loop {
            let ended = self.handle.as_ref().is_none_or(|h| h.is_finished());
            let left = self.size.load(Ordering::Acquire) - self.pos;
            if ended && left == 0 {
                self.join()?;
                return Ok(None);
            }
            if left >= 3200 || ended {
                let n = left.min(8000) as usize;
                let mut out = vec![];
                for f in &mut self.files {
                    let mut buf = vec![0; n * 2];
                    f.read_exact(&mut buf)?;
                    out.push(
                        buf.chunks_exact(2)
                            .map(|p| i16::from_le_bytes([p[0], p[1]]) as f32 / 32768.)
                            .collect(),
                    )
                }
                self.pos += n as u64;
                return Ok(Some(out));
            }
            thread::sleep(Duration::from_millis(25));
        }
    }
}
impl Drop for Recording {
    fn drop(&mut self) {
        if self.handle.is_some() {
            if let Ok(mut u) = self.state.lock() {
                u.stop = true;
            }
            let _ = self.join();
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wav_header() {
        let p = std::env::temp_dir().join(format!("test-wave-{}.wav", std::process::id()));
        let mut w = Wave::create(&p).unwrap();
        w.add(&vec![14i16; 16777]).unwrap();
        drop(w);
        let b = std::fs::read(&p).unwrap();
        assert_eq!(b.len(), 44 + 16777 * 2);
        assert_eq!(&b[36..40], b"data");
        assert_eq!(u32::from_le_bytes(b[40..44].try_into().unwrap()), 33554);
        std::fs::remove_file(p).unwrap();
    }
}
