use crate::{mel::Fbank, Res};
use windows::{
    core::{Interface, HSTRING},
    Storage::Streams::*,
    AI::MachineLearning::*,
};

pub struct Speaker {
    bank: Fbank,
    session: LearningModelSession,
}
fn norm(x: &mut [f32]) {
    let n = x.iter().map(|a| a * a).sum::<f32>().sqrt().max(1e-8);
    for a in x {
        *a /= n;
    }
}
fn sim(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}
impl Speaker {
    pub fn load() -> Res<Self> {
        let s = InMemoryRandomAccessStream::new()?;
        let wr = DataWriter::CreateDataWriter(&s)?;
        wr.WriteBytes(include_bytes!("../models/wespeaker.onnx"))?;
        wr.StoreAsync()?.get()?;
        wr.DetachStream()?;
        s.Seek(0)?;
        let model =
            LearningModel::LoadFromStream(&RandomAccessStreamReference::CreateFromStream(&s)?)?;
        let session = LearningModelSession::CreateFromModel(&model)?;
        Ok(Self {
            session,
            bank: Fbank::new(),
        })
    }
    pub fn embed(&self, pcm: &[f32]) -> Res<Vec<f32>> {
        if pcm.len() < 11200 {
            return Ok(vec![]);
        }
        let n = 1 + (pcm.len() - 400) / 160;
        let mut features = vec![0f32; n * 80];
        let x: Vec<_> = pcm.iter().map(|v| v * 32768.).collect();
        let mut mean = [0.; 80];
        for (i, row) in features.chunks_exact_mut(80).enumerate() {
            self.bank.frame(&x, 0, i, row);
            for (a, b) in mean.iter_mut().zip(row) {
                *a += *b;
            }
        }
        for row in features.chunks_exact_mut(80) {
            for (a, b) in row.iter_mut().zip(&mean) {
                *a -= b / n as f32;
            }
        }
        let t = TensorFloat::CreateFromShapeArrayAndDataArray(&[1, n as i64, 80], &features)?;
        let b = LearningModelBinding::CreateFromSession(&self.session)?;
        b.Bind(&HSTRING::from("feats"), &t)?;
        let res = self.session.Evaluate(&b, &HSTRING::new())?;
        let out: TensorFloat = res.Outputs()?.Lookup(&HSTRING::from("embs"))?.cast()?;
        let mut v = vec![0.; 256];
        if out.GetAsVectorView()?.GetMany(0, &mut v)? != 256 || v.iter().any(|a| !a.is_finite()) {
            return Ok(vec![]);
        }
        norm(&mut v);
        Ok(v)
    }
}
fn nearest(v: &[f32], c: &[Vec<f32>]) -> (usize, f32, f32) {
    let (mut k, mut first, mut second) = (0, -2., -2.);
    for (j, p) in c.iter().enumerate() {
        let s = sim(v, p);
        if s > first {
            second = first;
            first = s;
            k = j
        } else if s > second {
            second = s;
        }
    }
    (k, first, second)
}
// Spherical k-means with several deterministic farthest-point initializations.
// Short replies vote only on the final pass when long material is available.
pub fn cluster(data: &[(usize, u64, Vec<f32>)], count: usize) -> Vec<(usize, usize)> {
    if data.is_empty() {
        return vec![];
    }
    let mut train: Vec<_> = data.iter().filter(|x| x.1 >= 1450).map(|x| &x.2).collect();
    if train.len() < (count * 2).max(8) {
        train = data.iter().map(|x| &x.2).collect();
    }
    let k = count.min(train.len());
    if k < 2 {
        return vec![];
    }
    let mut best = vec![];
    let mut score = f32::NEG_INFINITY;
    for pass in 0..5 {
        let mut centers = vec![train[pass * train.len() / 5].clone()];
        while centers.len() < k {
            let v = train
                .iter()
                .min_by(|a, b| nearest(a, &centers).1.total_cmp(&nearest(b, &centers).1))
                .unwrap();
            centers.push((*v).clone());
        }
        for _ in 0..25 {
            let mut sums = vec![vec![0.; 256]; k];
            for v in &train {
                let i = nearest(v, &centers).0;
                for (a, b) in sums[i].iter_mut().zip(v.iter()) {
                    *a += b;
                }
            }
            for (v, c) in sums.iter_mut().zip(&centers) {
                if v.iter().all(|&x| x == 0.) {
                    *v = c.clone()
                } else {
                    norm(v)
                }
            }
            if centers == sums {
                break;
            }
            centers = sums;
        }
        let val = train.iter().map(|v| nearest(v, &centers).1).sum::<f32>();
        if val > score {
            best = centers;
            score = val
        }
    }
    let mut names = vec![0; k];
    let mut next = 1;
    data.iter()
        .filter_map(|(id, _, v)| {
            let (i, a, b) = nearest(v, &best);
            if a < 0.20 || a - b < 0.04 {
                return None;
            }
            if names[i] == 0 {
                names[i] = next;
                next += 1;
            }
            Some((*id, names[i]))
        })
        .collect()
}
