import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('shared_update', Path(__file__).with_name('update-shared-install.py'))
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)


class SharedUpdateTests(unittest.TestCase):
    def test_release_pointer_switches_source_and_runtime_together_and_keeps_original(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for revision in ['first', 'second']:
                for name in ['dist', 'src']:
                    directory = root / 'releases' / revision / name
                    directory.mkdir(parents=True)
                    (directory / 'revision').write_text(revision)
            (root / 'dist').mkdir()
            (root / 'dist/old').write_text('original')
            updater.atomic_link(root / 'releases/first', root / 'current')
            for name in ['dist', 'src']:
                updater.atomic_link(root / 'current' / name, root / name)
            self.assertEqual((root / 'dist.before-shared-update/old').read_text(), 'original')
            updater.atomic_link(root / 'releases/second', root / 'current')
            self.assertEqual((root / 'dist/revision').read_text(), 'second')
            self.assertEqual((root / 'src/revision').read_text(), 'second')

    def test_idle_check_reads_without_altering_running_sessions(self):
        with tempfile.TemporaryDirectory() as temp:
            database = Path(temp) / 'bridge.db'
            self.assertTrue(updater.is_idle(database))
            with sqlite3.connect(database) as connection:
                connection.execute('CREATE TABLE session (status TEXT)')
                connection.execute("INSERT INTO session VALUES ('running')")
            self.assertFalse(updater.is_idle(database))
            with sqlite3.connect(database) as connection:
                self.assertEqual(connection.execute('SELECT status FROM session').fetchone()[0], 'running')
                connection.execute("UPDATE session SET status='completed'")
            self.assertTrue(updater.is_idle(database))

    def test_update_rejects_dirty_or_unpublished_source_before_build_or_deployment(self):
        for dirty in [True, False]:
            with self.subTest(dirty=dirty), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                (root / 'install-manifest.json').write_text(json.dumps({'sourceRoot': str(root)}))
                calls = []
                def run(args, **kwargs):
                    calls.append(args)
                    if args[:3] == ['git', 'status', '--porcelain']:
                        return ' M src/service.ts' if dirty else ''
                    if args[:3] == ['git', 'remote', 'get-url']:
                        return 'https://github.com/pamekar/telegram-codex-bridge.git\n'
                    if args[:2] == ['git', 'rev-parse']:
                        return ('local' if args[2] == 'HEAD' else 'published') + '\n'
                    return ''
                with patch.object(updater, 'run', side_effect=run), patch.object(updater.sys, 'argv', ['update', '--install-root', str(root)]):
                    with self.assertRaisesRegex(RuntimeError, 'Commit or stash|Local HEAD'):
                        updater.main()
                self.assertFalse(any(args[0] == 'npm' for args in calls))
                self.assertFalse((root / 'current').exists())


if __name__ == '__main__':
    unittest.main()
