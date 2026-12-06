"""Offline unit tests for bin/prcrm CLI reusing the mock Espo HTTP handler."""
import contextlib
import importlib.machinery
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
import unittest.mock
import urllib.request

from mcp import server as s
from mcp import test_server as ts

BIN_PATH = Path(__file__).resolve().parent.parent / 'bin' / 'prcrm'
_loader = importlib.machinery.SourceFileLoader('prcrm_cli', str(BIN_PATH))
_spec = importlib.util.spec_from_loader('prcrm_cli', _loader)
prcrm = importlib.util.module_from_spec(_spec)
_loader.exec_module(prcrm)


class CliTests(unittest.TestCase):
    def setUp(self):
        self.http = ts.MockHTTPHandler(ts.FIXTURE)
        self.api = s.API('http://mock.test', 'test-only-not-a-real-key')
        self.api.opener = urllib.request.build_opener(self.http)
        self.server = s.Server(self.api)

    def run_cli(self, argv, server=None):
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = prcrm.run_cli(argv, server=self.server if server is None else server)
        return code, stdout.getvalue(), stderr.getvalue()

    def test_doctor_projects_and_rulebook(self):
        code, out, err = self.run_cli(['doctor', '--json'])
        self.assertEqual((code, err), (0, ''))
        data = json.loads(out)
        self.assertTrue(data['ok'])
        self.assertEqual(data['project_count'], 1)

        no_key_srv = s.Server(s.API('http://mock.test', ''))
        code, out, _ = self.run_cli(['doctor', '--json'], server=no_key_srv)
        self.assertEqual(code, 1)
        self.assertFalse(json.loads(out)['ok'])

        code, out, _ = self.run_cli(['projects'])
        self.assertEqual(code, 0)
        self.assertIn('| p1 | PR | Brand | 进行中 | 2026-11-01 ~ 2027-02-28 |', out)

        code, out, _ = self.run_cli(['rulebook', 'p1'])
        self.assertEqual(code, 0)
        self.assertIn('严禁付费', out)
        self.assertIn('2026-11-01', out)
        self.assertIn('Roborock, Dreame, Ecovacs', out)
        self.assertIn('kickstarter.com', out)

    def test_onboard_creator_guards_dry_run_and_idempotency(self):
        # 1. Blocked by risk (stopped.com)
        code, out, _ = self.run_cli([
            'onboard-creator', '--project', 'p1', '--name', 'Stopped',
            '--website', 'https://stopped.com', '--json',
        ])
        self.assertEqual(code, 2)
        self.assertEqual(json.loads(out)['status'], 'blocked')

        # 2. Invalid single-video YouTube URL rejected cleanly
        code, _, err = self.run_cli([
            'onboard-creator', '--project', 'p1', '--name', 'BadVideo',
            '--website', 'https://www.youtube.com/watch?v=abc123', '--json',
        ])
        self.assertEqual(code, 1)
        self.assertIn('creator channel/profile', err)

        # 3. Fuzzy name match asks for confirmation unless --force-fuzzy
        self.http.db['Account'].append({'id': 'clean1', 'name': 'CleanTechLab', 'cNormalizedDomain': 'cleantechlab.de'})
        code, out, _ = self.run_cli([
            'onboard-creator', '--project', 'p1', '--name', 'CleanTechLab',
            '--website', 'https://www.youtube.com/@CleanTechLab', '--json',
        ])
        self.assertEqual(code, 3)
        self.assertEqual(json.loads(out)['status'], 'needs_confirmation')

        # 4. Dry-run previews without writing
        accounts_before = len(self.http.db['Account'])
        code, out, _ = self.run_cli([
            'onboard-creator', '--project', 'p1', '--name', 'Creator Alpha',
            '--website', 'https://www.youtube.com/@CreatorAlpha/videos',
            '--email', 'alpha@creator.tv', '--platform', 'YouTube',
            '--followers', '95000', '--avg-views', '18000', '--market', 'DE,AT',
            '--dry-run', '--json',
        ])
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)['status'], 'dry_run')
        self.assertEqual(len(self.http.db['Account']), accounts_before)

        # 5. Real onboard creates media + contact + project_media
        code, out, _ = self.run_cli([
            'onboard-creator', '--project', 'p1', '--name', 'Creator Alpha',
            '--website', 'https://www.youtube.com/@CreatorAlpha/videos',
            '--email', 'alpha@creator.tv', '--contact-name', 'Alpha Desk',
            '--contact-type', '编辑部门/公共入口', '--role', 'Editor',
            '--beats', 'Smart Home（智能家居）,Gaming（游戏）',
            '--media-tier', 'Tier 2', '--media-scope-type', '综合型媒体',
            '--verticals', '智能家居,3C/消费电子', '--media-bio', '综合科技与智能家居频道',
            '--platform', 'YouTube',
            '--followers', '95000', '--avg-views', '18000', '--market', 'DE,AT', '--json',
        ])
        self.assertEqual(code, 0)
        created = json.loads(out)
        self.assertEqual(created['project_media_action'], 'created')
        self.assertEqual(created['media']['normalized_domain'], 'youtube.com/@creatoralpha')
        self.assertEqual(created['media']['media_tier'], 'Tier 2')
        self.assertEqual(created['media']['media_scope_type'], '综合型媒体')
        self.assertEqual(created['contact']['email'], 'alpha@creator.tv')
        self.assertEqual(created['contact']['editorial_role'], 'Editor')
        self.assertEqual(created['contact']['beats'], ['Smart Home（智能家居）', 'Gaming（游戏）'])
        pm_id = created['project_media']['id']

        # 6. Second onboard is idempotent and reuses project_media
        code, out, _ = self.run_cli([
            'onboard-creator', '--project', 'p1', '--name', 'Creator Alpha',
            '--website', 'https://m.youtube.com/@creatoralpha/about',
            '--email', 'alpha@creator.tv', '--json',
        ])
        self.assertEqual(code, 0)
        reused = json.loads(out)
        self.assertEqual(reused['project_media_action'], 'reused')
        self.assertEqual(reused['project_media']['id'], pm_id)

    def test_prep_review_list_digest_update_coverage_and_note(self):
        code, out, _ = self.run_cli([
            'prep-review', 'pm2',
            '--url', 'https://youtube.com/@creatora',
            '--format', 'YouTube 1 条开箱评测',
            '--brief', '精准德语区科技受众',
            '--mode', '付费合作', '--fee', '1200', '--currency', 'EUR',
            '--deliverables', '1 条长视频', '--revision-note', '已补齐最新报价与频道截图',
            '--json',
        ])
        self.assertEqual(code, 0)
        prepped = json.loads(out)
        self.assertEqual(prepped['current_stage'], '04 登记与审核')
        self.assertEqual(prepped['review_revision_note'], '已补齐最新报价与频道截图')
        self.assertEqual(prepped['quoted_fee'], 1200)

        code, out, _ = self.run_cli(['list', '--project', 'p1', '--ready', '--json'])
        self.assertEqual(code, 0)
        listed = json.loads(out)
        self.assertEqual(listed['total'], 1)
        self.assertEqual(listed['items'][0]['id'], 'pm2')

        code, out, _ = self.run_cli(['digest', '--project', 'p1', '--json'])
        self.assertEqual(code, 0)
        digest = json.loads(out)
        self.assertEqual(digest['summary']['ready_for_review'], 1)
        self.assertEqual(digest['summary']['unread_replies'], 1)
        self.assertEqual(digest['summary']['data_gaps'], 1)

        code, out, _ = self.run_cli(['digest', '--project', 'p1'])
        self.assertEqual(code, 0)
        self.assertIn('PR 项目执行简报', out)
        self.assertIn('待人工批量送审', out)

        code, out, _ = self.run_cli([
            'update', 'pm2', '--sample-sku', 'OMNI X1', '--recipient', 'Max', '--address', 'Berlin', '--json',
        ])
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)['sample_sku'], 'OMNI X1')

        code, out, _ = self.run_cli([
            'coverage', 'pm1', '--name', 'OMNI Video Review', '--url', 'https://youtube.com/watch?v=done1',
            '--date', '2026-11-28', '--views', '25000', '--data-nature', '后台实测', '--json',
        ])
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)['actual_views'], 25000)

        code, out, _ = self.run_cli([
            'note', 'CPrProjectMedia', 'pm2', '--text', '已完成初步沟通', '--source', 'Zoho 邮件', '--json',
        ])
        self.assertEqual(code, 0)
        self.assertIn('source: Zoho 邮件', json.loads(out)['post'])

    def test_upgrade_command(self):
        with unittest.mock.patch.object(prcrm.subprocess, 'run') as mock_run:
            mock_run.return_value = unittest.mock.Mock(returncode=0, stdout='Already up to date.\n', stderr='')
            with unittest.mock.patch.object(prcrm, 'REPO_ROOT', Path(__file__).resolve().parent.parent):
                with unittest.mock.patch.object(Path, 'exists', return_value=True):
                    code, out, err = self.run_cli(['upgrade', '--json'])
        self.assertEqual((code, err), (0, ''))
        self.assertTrue(json.loads(out)['ok'])

    def test_load_env_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / 'prcrm.env'
            env_file.write_text('# comment\nexport ESPOCRM_URL="https://crm.example.com"\nESPOCRM_API_KEY=\'secret123\'\n', encoding='utf-8')
            parsed = prcrm.load_env_file(env_file)
            self.assertEqual(parsed, {'ESPOCRM_URL': 'https://crm.example.com', 'ESPOCRM_API_KEY': 'secret123'})


if __name__ == '__main__':
    unittest.main()
