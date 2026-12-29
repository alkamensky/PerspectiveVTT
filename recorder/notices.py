from pathlib import Path
import subprocess, re
root=next((Path.home()/'.cargo/registry/src').glob('index.crates.io-*'))
entries=subprocess.check_output(['cargo','tree','--offline','--prefix','none','--edges','normal','--target','x86_64-pc-windows-msvc','--format','{p} {l}'],encoding='utf-8')
licenses=['TinyASR (Apache-2.0) and Apache licensed dependencies\n', Path('vendor/tinyasr/LICENSE').read_text(), 'Silero VAD', Path('vendor/silero-LICENSE.txt').read_text()]
used=set()
for line in sorted(set(entries.replace(' (*)','').splitlines())):
 name,ver,*other=line.split()
 if name in ['replika','tinyasr']:continue
 lib=root/(name+'-'+ver[1:])
 assert lib.is_dir(),lib
 licenses.append(line)
 matches=[p for p in lib.iterdir() if p.is_file() and p.name.lower().startswith(('license','licence','copyright','notice','copying')) and "apache" not in p.name.lower()]
 if name=='clipboard-win': licenses.extend(['clipboard-win · Douman', Path('vendor/boost-LICENSE.txt').read_text()])
 elif not matches and 'Apache' not in line:print("Check",line)
 for p in matches:
  text=p.read_text(encoding="utf-8",errors="replace").strip()
  if text not in used:licenses.append(text);used.add(text)
 if name=='epaint_default_fonts':
  for p in (lib/'fonts').glob('*.txt'):licenses += [p.name,p.read_text(encoding="utf-8")]
Path('LICENSES.txt').write_text('\n\n'.join(licenses),encoding="utf-8")
