"""Daizo signature alarm: a 'Dai-zo!' two-note hook over a 150 BPM beat,
rising arpeggios, a siren sweep and a build. ~16 s, loops cleanly."""
import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfilt
SR=44100; BPM=150; B=60/BPM; BARS=10; DUR=BARS*4*B; N=int(DUR*SR)
rng=np.random.default_rng(3); out=np.zeros(N)
t=lambda n: np.arange(n)/SR
def add(s,at,g=1):
    i=int(at*SR); s=s[:max(0,N-i)]*g; out[i:i+len(s)]+=s
def note(m): return 440*2**((m-69)/12)
def lead(f,d,bright=1.0):
    n=int(d*SR); tt=t(n)
    vib=1+0.006*np.sin(2*np.pi*6*tt)
    ph=2*np.pi*np.cumsum(f*vib)/SR
    s=np.sign(np.sin(ph))*0.5+0.5*np.sin(2*ph)*bright+0.3*np.sin(3*ph)
    e=np.minimum(1,tt/0.005)*np.exp(-tt*2.5)
    return sosfilt(butter(2,5000,'low',fs=SR,output='sos'),s*e)
def kick():
    n=int(0.25*SR); tt=t(n); f=45+120*np.exp(-tt*35)
    return np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-tt*12)
def clap():
    n=int(0.15*SR); return sosfilt(butter(2,[1000,3500],'band',fs=SR,output='sos'),rng.standard_normal(n))*np.exp(-t(n)*25)
def hat(): n=int(0.04*SR); return sosfilt(butter(2,8000,'high',fs=SR,output='sos'),rng.standard_normal(n))*np.exp(-t(n)*90)
# hook: "Dai-zo!" = up a fifth then octave jump, repeated with variations
HOOK=[(76,0.5),(83,0.5),(88,1.0),(None,0.5),(86,0.25),(88,0.25),(91,0.5),(88,1.0),(None,0.5)]
def play_hook(at,transpose=0,g=0.35):
    x=at
    for m,beats in HOOK:
        if m: add(lead(note(m+transpose),beats*B*0.95),x,g)
        x+=beats*B
for bar in range(BARS):
    t0=bar*4*B
    intensity=min(1,0.4+bar/6)
    for k in range(4):
        add(kick(),t0+k*B,0.8*intensity+0.2)
        if k%2: add(clap(),t0+k*B,0.35*intensity)
        for h in (0.5,0.75): add(hat(),t0+(k+h)*B,0.12)
    # bass
    root=[52,52,57,55][bar%4]
    for k in range(8):
        n_=int(B/2*SR); tt=t(n_); f=note(root-12+(12 if k%2 else 0))
        add(np.tanh(3*np.sin(2*np.pi*f*tt))*np.exp(-tt*6),t0+k*B/2,0.22)
    # fast arpeggio sparkle from bar 2
    if bar>=2:
        arp=[root+24,root+28,root+31,root+36]
        for k in range(16):
            add(lead(note(arp[k%4]),B/4*0.9,0.3),t0+k*B/4,0.08*intensity)
# hook every 2 bars, up a step in the second half
for bar in range(0,BARS,2): play_hook(bar*4*B, 0 if bar<6 else 2)
# siren sweeps at bars 4 and 8
for at in (4*4*B-2*B, 8*4*B-2*B):
    n=int(2*B*SR); tt=t(n); f=600+1400*(tt/tt[-1])**2
    add(np.sin(2*np.pi*np.cumsum(f)/SR)*(tt/tt[-1]),at,0.12)
out=np.tanh(out*1.4); out/=np.max(np.abs(out))/0.95
f=int(0.01*SR); out[:f]*=np.linspace(0,1,f); out[-f:]*=np.linspace(1,0,f)
wavfile.write('daizo_alarm.wav',SR,(out*32767).astype(np.int16)); print(round(DUR,2),'s')
