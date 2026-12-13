import json, subprocess, sys, tempfile, unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
class StudioTests(unittest.TestCase):
    def cli(self,cmd,project):
        return subprocess.run([sys.executable,str(ROOT/'studio.py'),cmd,'--project',str(project)],capture_output=True,text=True)
    def test_install_verify_collision(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d); self.assertEqual(self.cli('install',p).returncode,0)
            self.assertEqual(len(list((p/'.claude/skills').glob('*/SKILL.md'))),10)
            self.assertEqual(self.cli('verify',p).returncode,0)
            self.assertNotEqual(self.cli('install',p).returncode,0)
            f=p/'.claude/skills/motion-ui/SKILL.md'; f.write_text('modified')
            self.assertNotEqual(self.cli('verify',p).returncode,0)
            self.assertEqual(f.read_text(),'modified')
    def test_format(self):
        for p in (ROOT/'.claude/skills').glob('*/SKILL.md'):
            s=p.read_text(); self.assertTrue(s.startswith('---\nname: '+p.parent.name+'\ndescription: ')); self.assertIn('\n---\n',s[4:]); self.assertTrue((p.parent/'../../motion-library/standards.md').resolve().exists())
    def test_manifest(self):
        s=json.loads((ROOT/'upstream-sources.json').read_text()); self.assertEqual(len(s),7); self.assertEqual(len({r['id'] for r in s}),7); self.assertTrue(all(r['url'].startswith('https://github.com/') for r in s))
    def test_fetch_requires_install(self):
        with tempfile.TemporaryDirectory() as d: self.assertNotEqual(self.cli('fetch',d).returncode,0)
if __name__=='__main__': unittest.main()
