use replika::{win, win::Source};
use std::thread::sleep;
use std::time::{Duration, Instant};
#[link(name = "winmm")]
extern "system" {
    fn PlaySoundW(data: *const u8, m: usize, flags: u32) -> i32;
}
fn tone(hz: f32, secs: usize) -> Vec<u8> {
    let n = (secs * 16000 * 2) as u32;
    let mut out = b"RIFF".to_vec();
    out.extend((n + 36).to_le_bytes());
    out.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0\x80\x3e\0\0\0\x7d\0\0\x02\0\x10\0data");
    out.extend(n.to_le_bytes());
    for i in 0..n / 2 {
        let y = (i as f32 * hz * std::f32::consts::TAU / 16000.).sin();
        out.extend(((y * 48.) as i16).to_le_bytes());
    }
    out
}
fn size(p: &[i16], hz: f32) -> f32 {
    let (mut a, mut b) = (0., 0.);
    for (i, x) in p.iter().enumerate() {
        let (s, c) = (i as f32 * hz * std::f32::consts::TAU / 16000.).sin_cos();
        a += s * (*x as f32);
        b += c * (*x as f32);
    }
    a.hypot(b) / p.len() as f32 * 2.
}
fn main() -> replika::Res<()> {
    win::init()?;
    if std::env::args().nth(1).is_some() {
        sleep(Duration::from_millis(650));
        let p = tone(517., 2);
        assert_ne!(unsafe { PlaySoundW(p.as_ptr(), 0, 6) }, 0);
        sleep(Duration::from_millis(700));
        return Ok(());
    }
    let mut child = std::process::Command::new(std::env::current_exe()?)
        .arg("tone")
        .spawn()?;
    let mut source = Source::input(child.id())?;
    let q = tone(923., 3);
    assert_ne!(unsafe { PlaySoundW(q.as_ptr(), 0, 7) }, 0);
    let start = Instant::now();
    let mut data = vec![0; 16000];
    let mut audio = vec![];
    while start.elapsed().as_millis() < 2700 {
        let k = source.read(&mut data)?;
        audio.extend_from_slice(&data[..k]);
        sleep(Duration::from_millis(14));
    }
    child.wait()?;
    let first = audio
        .chunks_exact(3200)
        .map(|p| size(p, 517.))
        .fold(0., f32::max);
    let second = audio
        .chunks_exact(3200)
        .map(|p| size(p, 923.))
        .fold(0., f32::max);
    println!(
        "Frames {} target {:.3}, non-target {:.3}",
        audio.len(),
        first,
        second
    );
    assert!(first > 1.0 && second < first * 0.1);
    Ok(())
}
