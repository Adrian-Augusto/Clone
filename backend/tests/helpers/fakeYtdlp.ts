import fs from 'node:fs';
import path from 'node:path';

/**
 * Cria um executável que imita a interface de linha de comando do yt-dlp.
 * É um duplo de teste do binário externo (testa nosso código de execução, parsing e erros);
 * o código de produção nunca o utiliza.
 */
export function writeFakeYtdlp(dir: string, fixtures: { h264: string; hevc: string; vp9: string }): string {
  const info = {
    id: '1234567890123',
    title: 'Vídeo de Teste: ação/“demo”',
    uploader: 'tester',
    duration: 2,
    thumbnail: 'https://p16.tiktokcdn.com/thumb.jpg',
    formats: [
      { format_id: 'a', vcodec: 'none', acodec: 'aac', filesize: 10000 },
      { format_id: 'v360', vcodec: 'h264', acodec: 'none', width: 360, height: 640, fps: 30, filesize: 200000 },
      { format_id: 'v720', vcodec: 'h264', acodec: 'none', width: 720, height: 1280, fps: 30, filesize: 900000 },
    ],
  };
  const infoFile = path.join(dir, 'info.json');
  fs.writeFileSync(infoFile, JSON.stringify(info));
  const script = path.join(dir, 'fake-yt-dlp');
  fs.writeFileSync(
    script,
    `#!/bin/bash
args=("$@")
url="\${args[\${#args[@]}-1]}"
mode=info
out=""
for ((i=0;i<\${#args[@]};i++)); do
  [ "\${args[i]}" = "--version" ] && { echo 2099.01.01; exit 0; }
  [ "\${args[i]}" = "-f" ] && mode=download
  [ "\${args[i]}" = "-o" ] && out="\${args[i+1]}"
done
case "$url" in
  *@privateuser*) echo "ERROR: [TikTok] This account is private" >&2; exit 1;;
  *@gone*) echo "ERROR: [TikTok] Video not available" >&2; exit 1;;
  *@brokenext*) echo "ERROR: something exploded in the extractor" >&2; exit 1;;
  *@slowinfo*) sleep 30; exit 0;;
  *@longvideo*) if [ $mode = info ]; then echo '{"id":"1","duration":99999,"formats":[{"vcodec":"h264","acodec":"aac","height":720,"width":404}]}'; exit 0; fi;;
esac
if [ $mode = info ]; then cat "${infoFile}"; exit 0; fi
dest="\${out/'%(ext)s'/mp4}"
case "$url" in
  *@slowdl*) echo "[download]   5.0% of 1MiB"; sleep 30;;
  *@hugefile*) echo "[download] File is larger than max-filesize (999 bytes > 100 bytes). Aborting." ; exit 0;;
  *@corrupt*) head -c 5000 /dev/urandom > "$dest"; exit 0;;
  *@hevcuser*) cp "${fixtures.hevc}" "$dest";;
  *@vp9user*) dest="\${out/'%(ext)s'/webm}"; cp "${fixtures.vp9}" "$dest";;
  *) cp "${fixtures.h264}" "$dest";;
esac
echo "[download]  50.0% of 1MiB"
echo "[download] 100.0% of 1MiB"
exit 0
`,
    { mode: 0o755 },
  );
  return script;
}
