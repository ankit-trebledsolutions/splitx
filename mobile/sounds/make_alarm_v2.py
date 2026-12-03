"""Daizo alarm v2: Bollywood/bhangra. 104 BPM dhol chaal, tumbi hook (Karplus-Strong),
harmonium chords, tanpura drone, chimta jingles. 12 bars ~27.7 s, loops."""
import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfilt
SR=44100; BPM=104; ST=60/BPM/4; BARS=12; N=int(BARS*16*ST*SR)
rng=np.random.default_rng(11); L=np.zeros(N); R=np.zeros(N)
T=lambda n: np.arange(n)/SR
def note(m): return 440*2**((m-69)/12)
def sw(step): return step*ST + (0.035 if step%2 else 0)   # swing on off-16ths
def add(x,at,g=1,pan=0):
    i=int(at*SR)
    if i>=N: return
    x=x[:N-i]*g; L[i:i+len(x)]+=x*np.sqrt(.5*(1-pan)); R[i:i+len(x)]+=x*np.sqrt(.5*(1+pan))
lp=lambda x,f: sosfilt(butter(2,f,'low',fs=SR,output='sos'),x)
hp=lambda x,f: sosfilt(butter(2,f,'high',fs=SR,output='sos'),x)
bp=lambda x,a,b: sosfilt(butter(2,[a,b],'band',fs=SR,output='sos'),x)
def dagga():  # dhol bass side
    n=int(.45*SR); t=T(n); f=62+70*np.exp(-t*25)
    s=np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-t*7)+0.3*lp(rng.standard_normal(n),900)*np.exp(-t*60)
    return np.tanh(1.6*s)
def tilli():  # dhol stick side
    n=int(.18*SR); t=T(n)
    s=np.sin(2*np.pi*410*t+3*np.exp(-t*80))*np.exp(-t*30)+0.7*bp(rng.standard_normal(n),1500,6000)*np.exp(-t*45)
    return s
def chimta():
    n=int(.12*SR); t=T(n)
    s=sum(np.sin(2*np.pi*f*t) for f in (3200,4150,5300,6900))*0.25+0.4*hp(rng.standard_normal(n),6000)
    return s*np.exp(-t*35)
def ks(f,dur,bright=0.996,buzz=0.0):  # tumbi/sitar pluck
    n=int(dur*SR); p=max(2,int(SR/f)); buf=rng.uniform(-1,1,p); out=np.zeros(n)
    for i in range(n):
        v=buf[i%p]; out[i]=v
        buf[i%p]=bright*0.5*(v+buf[(i+1)%p])
    if buzz: out=np.tanh(out*(1+buzz))+buzz*0.2*np.sign(out)*np.abs(out)**0.5
    return hp(out,180)*np.minimum(1,T(n)/0.002)
def harmonium(ms,dur):
    n=int(dur*SR); t=T(n); s=np.zeros(n)
    for m in ms:
        for d in (-0.08,0.08):
            ph=2*np.pi*note(m)*2**(d/12)*t
            s+=sum(np.sin(k*ph)/k for k in range(1,8))
    s=lp(s,2400)/(len(ms)*4)
    e=np.minimum(1,t/0.06)*np.minimum(1,(dur-t)/0.15)*(1+0.08*np.sin(2*np.pi*5*t))
    return s*e
# --- drone (D + A), whole length
t=T(N); dr=np.zeros(N)
for m,g in ((50,1),(57,.7),(62,.5)):
    ph=2*np.pi*note(m)*t; dr+=g*sum(np.sin(k*ph)*np.exp(-k*.5) for k in range(1,6))
dr=lp(dr,1500)*(0.75+0.25*np.sin(2*np.pi*t/3.4)); L+=dr*0.035; R+=dr*0.035
# --- dhol chaal per bar: dagga D, tilli t (16 steps)
DAGGA=[0,6,10]; TILLI=[3,4,8,11,12,14,15]
CH=[[62,65,69],[60,64,67],[58,62,65],[60,64,69]]  # Dm C Bb A-ish (Bollywood minor)
HOOK=[(0,74,2),(2,74,1),(3,72,1),(4,74,2),(6,77,2),(8,76,1),(9,74,1),(10,72,2),(12,69,4),
      (16,74,2),(18,74,1),(19,72,1),(20,74,2),(22,79,2),(24,77,1),(25,76,1),(26,74,1),(27,72,1),(28,74,4)]
ANS=[(0,81,1),(1,79,1),(2,77,1),(3,76,1),(4,77,2),(6,74,2),(8,72,1),(9,74,1),(10,76,2),(12,74,4)]
for bar in range(BARS):
    t0=bar*16
    full = 1 <= bar <= 10
    if bar>=1:
        for s in range(16):
            if s in DAGGA: add(dagga(), sw(t0+s), .75 if full else .5)
            if s in TILLI: add(tilli(), sw(t0+s), .32, pan=.15)
            if s%4==2 and bar>=2: add(chimta(), sw(t0+s), .18, pan=-.4)
        if bar in (4,8,10):  # dhol roll fill at bar end
            for k in range(8): add(tilli(), sw(t0+8+k), .22+.03*k, pan=.15)
    else:
        for s in (0,8,12): add(tilli(), sw(t0+s), .2)
    if bar>=3: add(harmonium(CH[bar%4], 16*ST), t0*ST, .55)
    # bass hits follow dagga with chord root
    if bar>=1:
        for s in DAGGA:
            n=int(.35*SR); tt=T(n); f=note(CH[bar%4][0]-24)
            add(np.sin(2*np.pi*f*tt)*np.exp(-tt*6), sw(t0+s), .35)
# tumbi hook (2-bar phrase) on bars 0-1, 2-3, 6-7, 10-11 ; sitar answer on 4-5, 8-9
for start,ph,ins in ((0,HOOK,'t'),(2,HOOK,'t'),(4,ANS,'s'),(6,HOOK,'t'),(8,ANS,'s'),(10,HOOK,'t')):
    for st,m,d in ph:
        at=sw(start*16+st)
        if ins=='t': add(ks(note(m),d*ST+0.25,0.994,0.6), at, .42, pan=.25)
        else: add(ks(note(m-12),d*ST+0.6,0.998,1.4), at, .5, pan=-.25)
mix=np.stack([L,R],1); mix=np.tanh(mix*1.5)/np.tanh(1.5); mix/=np.max(np.abs(mix))/0.93
f=int(.008*SR); mix[:f]*=np.linspace(0,1,f)[:,None]; mix[-f:]*=np.linspace(1,0,f)[:,None]
wavfile.write('daizo_alarm_v2_bollywood.wav',SR,(mix*32767).astype(np.int16)); print(N/SR,'s')
