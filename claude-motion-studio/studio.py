#!/usr/bin/env python3
"""Install original skills, or fetch upstream repositories without executing them."""
import argparse, json, os, re, shutil, subprocess, sys, tempfile
from pathlib import Path
ROOT = Path(__file__).resolve().parent
SOURCES = json.loads((ROOT/'upstream-sources.json').read_text())

def destination(args):
    return (Path.home() if args.personal else Path(args.project).expanduser().resolve())/'.claude'

def install(dest):
    # Refuse collisions rather than changing the user's existing skill files.
    pairs=[(p,dest/'skills'/p.name) for p in sorted((ROOT/'.claude/skills').iterdir()) if p.is_dir()]
    pairs.append((ROOT/'.claude/motion-library',dest/'motion-library'))
    conflicts=[str(b) for a,b in pairs if b.exists() or b.is_symlink()]
    if conflicts: raise RuntimeError('Existing targets; no files copied. Back up or choose another project:\n'+'\n'.join(conflicts))
    for a,b in pairs:
        b.parent.mkdir(parents=True,exist_ok=True); shutil.copytree(a,b)
    print(f'Installed {len(pairs)-1} original skills in {dest}/skills')

def git(args, cwd=None):
    env={k:v for k,v in os.environ.items() if not k.startswith('GIT_')}
    env.update(GIT_TERMINAL_PROMPT='0',GIT_CONFIG_NOSYSTEM='1',GIT_CONFIG_GLOBAL=os.devnull)
    return subprocess.run(['git','-c','core.hooksPath='+os.devnull,'-c','credential.helper=','-c','protocol.file.allow=never',*args],cwd=cwd,env=env,check=True,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=180).stdout.strip()

def fetch(dest):
    library=dest/'motion-library'
    if not (library/'standards.md').is_file(): raise RuntimeError('Install original skills first.')
    upstream=library/'upstream'; upstream.mkdir(exist_ok=True)
    lock=library/'source-lock.json'; records={}
    if lock.exists(): records={x['id']:x for x in json.loads(lock.read_text())}
    failed=0
    for source in SOURCES:
        key=source['id']; target=upstream/key
        try:
            if target.exists() or target.is_symlink():
                record=records.get(key,{})
                if target.is_symlink() or record.get('status')!='fetched' or git(['rev-parse','HEAD'],target)!=record.get('commit') or git(['status','--porcelain','--untracked-files=all'],target):
                    raise RuntimeError('Existing checkout not clean and locked; inspect manually. No overwrite.')
                print(f'{key}: already fetched {record["commit"]}'); continue
            with tempfile.TemporaryDirectory(dir=upstream) as td:
                checkout=Path(td)/'repo'
                git(['clone','--no-checkout','--depth','1','--no-tags','--',source['url'],str(checkout)])
                commit=git(['rev-parse','HEAD'],checkout)
                if not re.fullmatch(r'[0-9a-f]{40,64}',commit): raise RuntimeError('Unexpected commit hash')
                # Reject symlinks, submodules and unexpected executable filters before checkout.
                entries=git(['ls-tree','-r','HEAD'],checkout).splitlines()
                risks=[x for x in entries if x.startswith(('120000 ','160000 '))]
                if risks: raise RuntimeError('Repository contains symlinks or submodules; manual review required')
                git(['-c','filter.lfs.smudge=','-c','filter.lfs.required=false','checkout','--detach',commit],checkout)
                skills=sorted(str(p.relative_to(checkout)) for p in checkout.rglob('SKILL.md') if p.is_file())
                licenses=sorted(str(p.relative_to(checkout)) for p in checkout.iterdir() if p.is_file() and p.name.upper().startswith(('LICENSE','NOTICE','COPYING')))
                records[key]={**source,'commit':commit,'status':'fetched','review':'pending','skills':skills,'license_files':licenses}
                checkout.rename(target)
                print(f'{key}: {commit} — {len(skills)} candidate skill files; review pending')
        except (OSError,RuntimeError,subprocess.SubprocessError) as e:
            failed+=1
            message=(getattr(e,'stderr',None) or str(e))[-1500:]
            records[key]={**source,'status':'failed','error':message}; print(f'{key}: FAILED: {message}',file=sys.stderr)
        tmp=lock.with_suffix('.tmp'); tmp.write_text(json.dumps(list(records.values()),indent=2)+'\n'); tmp.replace(lock)
    print('Upstream clones remain outside the active skills directory. No third-party code executed.')
    return 1 if failed else 0

def verify(dest):
    for p in sorted((ROOT/'.claude/skills').glob('*/SKILL.md')):
        q=dest/'skills'/p.parent.name/'SKILL.md'
        if not q.is_file() or q.read_bytes()!=p.read_bytes(): raise RuntimeError(f'Missing or modified skill: {q}')
    for p in (ROOT/'.claude/motion-library').rglob('*'):
        if p.is_file():
            q=dest/'motion-library'/p.relative_to(ROOT/'.claude/motion-library')
            if not q.is_file() or q.read_bytes()!=p.read_bytes(): raise RuntimeError(f'Missing or modified library: {q}')
    print('Original skills and library verified byte-for-byte.')
    lock=dest/'motion-library/source-lock.json'
    if lock.is_file():
        for record in json.loads(lock.read_text()): print(record['id'],record['status'],record.get('commit') or '-')
    else: print('Upstream repositories not fetched.')
    return 0

def main():
    p=argparse.ArgumentParser(description=__doc__); p.add_argument('command',choices=['install','fetch','verify']); g=p.add_mutually_exclusive_group(); g.add_argument('--project',default='.'); g.add_argument('--personal',action='store_true'); args=p.parse_args()
    try:
        dest=destination(args)
        if args.command=='install': install(dest); return 0
        if args.command=='fetch': return fetch(dest)
        return verify(dest)
    except (RuntimeError,OSError,ValueError) as e: print(e,file=sys.stderr); return 1
if __name__=='__main__': sys.exit(main())
