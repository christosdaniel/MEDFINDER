// node render.cjs <dir> <end: soon|download> <out.mp4> [--stills t1,t2,...]
const { chromium } = require('playwright'); const { spawn } = require('child_process'); const path = require('path');
const [dir, end, out, flag, list] = process.argv.slice(2); const audio = process.env.AUDIO || path.join(dir, 'music.wav');
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  await pg.goto('file://' + path.join(dir, 'ad.html') + '?end=' + end); await pg.evaluate(() => document.fonts.ready); await pg.waitForTimeout(500);
  if (flag === '--stills') {
    for (const t of list.split(',')) { await pg.evaluate((x) => window.seek(x), Number(t)); await pg.screenshot({ path: `${out}-${t}.png` }); }
    return b.close();
  }
  const D = await pg.evaluate(() => window.DURATION); const N = Math.round(D * 30);
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '30', '-f', 'image2pipe', '-c:v', 'mjpeg', '-i', '-', '-i', audio,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '160k', '-af', 'afade=t=out:st=' + (D - 0.65) + ':d=0.65', '-t', String(D), '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  for (let i = 0; i < N; i++) {
    await pg.evaluate((x) => window.seek(x), i / 30);
    const buf = await pg.screenshot({ type: 'jpeg', quality: 94 });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end(); await new Promise((r) => ff.on('close', r)); await b.close(); console.log('frames', N);
})();
