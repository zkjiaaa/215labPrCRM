"""Offline tests: mock HTTP handler, actual urllib stack, RPC and subprocess stdio."""
import copy
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit
from urllib.request import BaseHandler

from mcp import server as s


class Response(io.BytesIO):
    def __init__(self, data):
        super().__init__(json.dumps(data, ensure_ascii=False).encode())
        self.code, self.msg = 200, "OK"

    def info(self):
        return {}


class MockHTTPHandler(BaseHandler):
    """A deterministic in-process Espo REST HTTP handler; no listening socket."""
    handler_order = 100

    def __init__(self, records=None):
        self.db = copy.deepcopy(records or {})
        self.calls = []
        self.page_size = 2  # Exercise server-clamped pagination.
        self.failure = None
        self.omit_collection_email_details = False

    def http_open(self, request):
        parsed = urlsplit(request.full_url)
        parts = parsed.path.split('/api/v1/')[1].split('/')
        scope, identity = parts[0], parts[1] if len(parts) > 1 else None
        body = json.loads(request.data) if request.data else None
        self.calls.append((request.get_method(), scope, identity, body, request))
        if self.failure:
            raise self.failure
        rows = self.db.setdefault(scope, [])
        if request.get_method() == 'GET':
            query = parse_qs(parsed.query)
            collection_scope = scope
            if scope == 'Account' and len(parts) == 3 and parts[2] == 'contacts':
                rows = [r for r in self.db.get('Contact', []) if r.get('accountId') == identity
                        or identity in (r.get('accountsIds') or [])]
                collection_scope = 'Contact'
            elif identity:
                row = next((r for r in rows if r['id'] == identity), None)
                if row is None:
                    raise HTTPError(request.full_url, 404, 'Missing', {}, None)
                return Response(row)
            index = 0
            while f'where[{index}][type]' in query:
                kind = query[f'where[{index}][type]'][0]
                attribute = query[f'where[{index}][attribute]'][0]
                key = f'where[{index}][value]'
                if kind == 'equals':
                    values = query[key]
                elif kind == 'in':
                    values = query.get(key + '[]', [])
                    if not values:
                        value_index = 0
                        while f'{key}[{value_index}]' in query:
                            values.extend(query[f'{key}[{value_index}]'])
                            value_index += 1
                else:
                    raise AssertionError('Unsupported where type: ' + kind)
                if collection_scope == 'Contact' and attribute == 'emailAddress':
                    wanted = {v.strip().lower() for v in values}
                    rows = [r for r in rows if s.emails_of(r) & wanted]
                else:
                    rows = [r for r in rows if r.get(attribute) in values]
                index += 1
            offset = int(query.get('offset', ['0'])[0])
            batch = copy.deepcopy(rows[offset:offset + self.page_size])
            if collection_scope == 'Contact' and self.omit_collection_email_details:
                for row in batch:
                    row.pop('emailAddressData', None)
            return Response({'list': batch, 'total': len(rows)})
        if request.get_method() == 'POST':
            if scope == 'CPrProjectMedia':
                if any(r.get('prProjectId') == body['prProjectId'] and r.get('mediaId') == body['mediaId'] for r in rows):
                    raise HTTPError(request.full_url, 400, 'Duplicate', {'X-Status-Reason': '该媒体已在当前项目中建档'}, None)
                media = next((r for r in self.db.get('Account', []) if r['id'] == body['mediaId']), {})
                if media.get('cMediaStatus') == '停刊' and body.get('cCurrentStage') != '10 暂缓／结束':
                    raise HTTPError(request.full_url, 400, 'Gate', {'X-Status-Reason': '该媒体已停刊'}, None)
            row = {'id': scope.lower() + str(len(rows) + 1), **body}
            rows.append(row)
            return Response(row)
        if request.get_method() == 'PUT':
            row = next(r for r in rows if r['id'] == identity)
            row.update(body)
            return Response(row)
        raise AssertionError('Unexpected HTTP request')


FIXTURE = {
    'CPrProject': [{'id': 'p1', 'name': 'PR', 'cLarkpWcBP5v': '进行中', 'cLarkdLoFUgH': 'Brand',
        'cLarkKxpMRDb': ['DE'], 'cLarkZf0Q82k': 10, 'cStartDate': '2026-11-01', 'cEndDate': '2027-02-28',
        'cCompetitorBrands': 'Roborock, Dreame, Ecovacs', 'cCompetitorProducts': 'Roborock S8 MaxV Ultra',
        'cCrowdfundingUrl': 'https://www.kickstarter.com/projects/demo/item',
        'cCrowdfundingNote': 'Kickstarter 已筹 $1.2M，概念验证完成',
        'cRulebookSummary': '规则',
        'cAllowedChannels': ['YouTube'], 'cBlockedChannels': ['Deal/导购'], 'cMinMonthlyVisits': 10000,
        'cMinFollowers': 1000, 'cMinAvgViews': 100, 'cPaidPolicy': '严禁付费',
        'cDefaultSamplePolicy': '需退回', 'cSenderEmail': 'pr@example.com', 'cSenderName': 'PR',
        'cProductSkuCatalog': 'SKU', 'cFactSheetUrl': 'https://example.com/facts'}],
    'Account': [
        {'id': 'a1', 'name': 'Example', 'cNormalizedDomain': 'example.com', 'website': 'https://example.com',
         'cAliasDomains': 'old.example.com', 'parentId': 'g1', 'cLark9ykX5oR': ['英语'],
         'cLarkBN3e52P': 'source', 'cLarkUnknown': 'never expose', 'cFeishuSnapshot': 'private'},
        {'id': 'g1', 'name': 'Group', 'cNormalizedDomain': 'group.com', 'cOutreachPolicy': '明确拒收主动PR', 'parentId': 'g2'},
        {'id': 'g2', 'name': 'Umbrella', 'cMediaStatus': '停刊', 'parentId': 'g1'},
        {'id': 'a2', 'name': 'Stopped', 'cNormalizedDomain': 'stopped.com', 'cMediaStatus': '停刊'},
    ],
    'Contact': [{'id': 'c1', 'accountId': 'a1', 'emailAddress': 'editor@example.com',
         'emailAddressData': [{'emailAddress': 'alternate@example.com', 'primary': False}],
         'cDoNotContact': True, 'cContactReachability': '退订拒联'}],
    'CPrProjectMedia': [
        {'id': 'pm1', 'prProjectId': 'p1', 'mediaId': 'a1', 'cCurrentStage': '09 已上线',
         'cNextFollowUp': '2026-01-01 00:00:00', 'cDataGaps': ['缺上线链接'], 'cNextAction': '补链接'},
        {'id': 'pm2', 'prProjectId': 'p1', 'mediaId': 'a1', 'cCurrentStage': '03 沟通中',
         'cHasUnreadReply': True, 'cNextFollowUp': '2099-01-01 00:00:00', 'cDataGaps': []},
        {'id': 'pm3', 'prProjectId': 'p2', 'mediaId': 'a1', 'cNextFollowUp': None},
    ],
}


class AgentTests(unittest.TestCase):
    def setUp(self):
        self.http = MockHTTPHandler(FIXTURE)
        self.api = s.API('http://mock.test', 'test-only-not-a-real-key')
        import urllib.request
        self.api.opener = urllib.request.build_opener(self.http)
        self.server = s.Server(self.api)

    def call(self, tool_name, **args):
        return self.server.call(tool_name, args)

    def test_project_mapping_rulebook(self):
        rows = self.call('list_projects')
        self.assertEqual(rows[0]['target_count'], 10)
        self.assertEqual(rows[0]['status'], '进行中')
        rule = self.call('get_project_rulebook', project_id='p1')
        for field in ['start_date', 'end_date', 'competitor_brands', 'competitor_products',
                      'crowdfunding_url', 'crowdfunding_note',
                      'allowed_channels', 'blocked_channels', 'min_monthly_visits', 'min_followers',
                      'min_avg_views', 'paid_policy', 'default_sample_policy', 'sender_email',
                      'sender_name', 'product_sku_catalog', 'fact_sheet_url', 'rulebook_summary']:
            self.assertIn(field, rule)
        self.assertEqual(rule['start_date'], '2026-11-01')
        self.assertEqual(rule['end_date'], '2027-02-28')
        self.assertNotIn('cLark', json.dumps(rule))

    def test_all_historical_maps(self):
        for scope, mapping in s.MAPS.items():
            raw = {v: 'value' for v in mapping.values()}
            self.assertEqual(set(s.semantic(scope, raw)), set(mapping))
        row = s.semantic('Account', FIXTURE['Account'][0])
        self.assertEqual(row['languages'], ['英语'])
        self.assertNotIn('cLark', json.dumps(row))
        self.assertNotIn('private', json.dumps(row))

    def test_domain_normalization(self):
        for value in ['HTTPS://WWW.Example.COM.:443/path?a=b#x', '//www.example.com/path', 'example.com']:
            self.assertEqual(s.normalize_domain(value), 'example.com')
        self.assertEqual(s.normalize_domain('https://例子.测试'), 'xn--fsqu00a.xn--0zwm56d')
        self.assertEqual(s.normalize_domain('news.example.co.uk'), 'news.example.co.uk')
        for value in ['', 'localhost', 'ftp://example.com', 'https://user:pass@example.com',
                      'https://bad_host.com', 'https://-bad.com', 'exa mple.com', 'https://example.com:bad', '\\example.com']:
            with self.subTest(value=value), self.assertRaises(s.ToolError):
                s.normalize_domain(value)

    def test_dedupe_three_layers_and_pagination(self):
        result = self.call('dedupe_media', website='https://www.example.com/x', emails=['ALTERNATE@example.com'], project_id='p1')
        self.assertTrue(result['outreach_blocked'])
        self.assertEqual({r['layer'] for r in result['risks']}, {'group', 'contact'})
        self.assertEqual(len(result['groups']), 2)  # Cycle terminates.
        self.assertEqual(len(result['existing_project_media']), 2)
        result = self.call('dedupe_media', domain='stopped.com')
        self.assertEqual(result['risks'][0]['reason'], '停刊')
        self.assertEqual(result['risks'][0]['layer'], 'media')

    def test_fuzzy_alias_and_name(self):
        self.assertIn('alias_fuzzy', self.call('dedupe_media', domain='old.example.com')['matches'][0]['reasons'])
        self.assertIn('name_fuzzy', self.call('dedupe_media', name='Exampel')['matches'][0]['reasons'])
        self.assertTrue(self.call('dedupe_media', emails=['editor@example.com'])['contacts'][0]['do_not_contact'])
        self.assertEqual(self.call('dedupe_media', domain='unique.com')['matches'], [])
        with self.assertRaises(s.ToolError):
            self.call('dedupe_media')
        with self.assertRaises(s.ToolError):
            self.call('dedupe_media', domain='one.com', website='two.com')

    def test_upsert_idempotent_media_contact(self):
        args = dict(media={'name': 'New', 'website': 'https://www.new.com', 'languages': ['德语'],
                          'monthly_visits': 4000, 'traffic_metric_type': 'Visits', 'parent_id': 'g1'},
                    contact={'email': 'New@new.com', 'last_name': 'Editor'})
        one = self.call('upsert_media_and_contact', **args)
        two = self.call('upsert_media_and_contact', **args)
        self.assertEqual(one, two)
        self.assertEqual(len(self.http.db['Account']), 5)
        self.assertEqual(len(self.http.db['Contact']), 2)
        raw = self.http.db['Account'][-1]
        self.assertEqual(raw['cNormalizedDomain'], 'new.com')
        self.assertEqual(raw['cLark9ykX5oR'], ['德语'])
        self.assertEqual(self.http.db['Contact'][-1]['accountId'], one['media']['id'])
        self.assertEqual(self.http.db['Contact'][-1]['emailAddress'], 'new@new.com')

    def test_upsert_reuses_secondary_email(self):
        result = self.call('upsert_media_and_contact', media={'name': 'Example', 'website': 'example.com'},
                           contact={'email': 'alternate@example.com', 'editorial_beat': 'Tech'})
        self.assertEqual(result['contact']['id'], 'c1')
        self.assertEqual(len(self.http.db['Contact']), 1)

    def test_collection_omitted_secondary_email_uses_contact_detail(self):
        self.http.omit_collection_email_details = True
        result = self.call('dedupe_media', emails=['ALTERNATE@example.com'])
        self.assertEqual(result['contacts'][0]['id'], 'c1')
        result = self.call('upsert_media_and_contact', media={'name': 'Example', 'website': 'example.com'},
                           contact={'email': 'alternate@example.com'})
        self.assertEqual(result['contact']['id'], 'c1')
        self.assertEqual(len(self.http.db['Contact']), 1)
        self.assertTrue(any(c[:3] == ('GET', 'Contact', 'c1') for c in self.http.calls))

    def test_contact_queries_never_scan_or_hydrate_unrelated_contacts(self):
        self.http.omit_collection_email_details = True
        self.http.db['Contact'].extend(
            {'id': f'unrelated{i}', 'accountId': 'a2', 'emailAddress': f'editor{i}@stopped.com'}
            for i in range(1146))
        cases = [
            ('dedupe_media', {'emails': ['ALTERNATE@example.com', 'editor@example.com']}),
            ('dedupe_media', {'domain': 'example.com'}),
            ('dedupe_media', {'emails': ['missing@example.com']}),
            ('upsert_media_and_contact', {'media': {'name': 'Example', 'website': 'example.com'},
                                          'contact': {'email': 'alternate@example.com'}}),
            ('upsert_media_and_contact', {'media': {'name': 'New', 'website': 'new.com'},
                                          'contact': {'email': 'new@new.com'}}),
        ]
        for tool, args in cases:
            with self.subTest(tool=tool, args=args):
                self.http.calls.clear()
                self.call(tool, **args)
                details = [c[2] for c in self.http.calls if c[0:2] == ('GET', 'Contact') and c[2]]
                self.assertTrue(set(details) <= {'c1'})
                self.assertLessEqual(len(details), 1)
                for method, scope, identity, _, request in self.http.calls:
                    if method != 'GET' or identity:
                        continue
                    query = parse_qs(urlsplit(request.full_url).query)
                    if scope == 'Contact':
                        self.assertEqual(query['where[0][type]'], ['equals'])
                        self.assertEqual(query['where[0][attribute]'], ['emailAddress'])
                        self.assertTrue(args.get('emails') or args.get('contact'))
                    if scope == 'Account' and tool == 'upsert_media_and_contact':
                        self.assertEqual(query['where[0][attribute]'], ['cNormalizedDomain'])
                        self.assertEqual(query['where[0][value]'], [s.normalize_domain(args['media']['website'])])

    def test_related_contacts_pagination_and_multiple_accounts(self):
        self.http.omit_collection_email_details = True
        self.http.db['Contact'].extend(
            {'id': f'related{i}', 'accountId': 'a2', 'accountsIds': ['a1', 'g1'],
             'emailAddress': f'primary{i}@example.com',
             'emailAddressData': [{'emailAddress': f'secondary{i}@example.com'}],
             'cDoNotContact': True} for i in range(4))
        result = self.call('dedupe_media', domain='example.com')
        self.assertEqual({r['id'] for r in result['contacts']}, {'c1', *(f'related{i}' for i in range(4))})
        self.assertEqual(len([r for r in result['risks'] if r['layer'] == 'contact']), 5)
        details = [c[2] for c in self.http.calls if c[:2] == ('GET', 'Contact')]
        self.assertEqual(len(details), 5)
        self.assertEqual(len(set(details)), 5)
        self.assertTrue(any('/Account/a1/contacts' in c[4].full_url for c in self.http.calls))
        self.assertTrue(all(r['email_addresses'] for r in result['contacts']))

    def test_filtered_pagination_includes_secondary_emails(self):
        self.http.omit_collection_email_details = True
        rows = self.api.all('Contact', {'where[0][type]': 'in',
            'where[0][attribute]': 'emailAddress',
            'where[0][value][0]': 'ALTERNATE@example.com', 'where[0][value][1]': 'missing@example.com'})
        self.assertEqual([r['id'] for r in rows], ['c1'])
        self.assertNotIn('emailAddressData', rows[0])
        rows = self.api.all('Account', {'where[0][type]': 'in', 'where[0][attribute]': 'id',
            **{f'where[0][value][{i}]': identity for i, identity in enumerate(['a1', 'g1', 'g2'])}})
        self.assertEqual([r['id'] for r in rows], ['a1', 'g1', 'g2'])

    def test_upsert_conflicts_do_not_write(self):
        with self.assertRaises(s.ToolError):
            self.call('upsert_media_and_contact', media={'name': 'Other', 'website': 'other.com'}, contact={'email': 'editor@example.com'})
        self.assertFalse(any(c[0] in ('POST', 'PUT') for c in self.http.calls))
        self.http.db['Account'].append({**FIXTURE['Account'][0], 'id': 'duplicate'})
        with self.assertRaises(s.ToolError):
            self.call('upsert_media_and_contact', media={'name': 'Ex', 'website': 'example.com'})
        with self.assertRaises(s.ToolError):
            self.call('upsert_media_and_contact', media={'name': 'Ex'})
        with self.assertRaises(s.ToolError):
            self.call('upsert_media_and_contact', media={'name': 'Ex', 'website': 'one.com', 'normalized_domain': 'two.com'})

    def test_backend_duplicate_and_gate_preserved(self):
        with self.assertRaisesRegex(s.ToolError, '400'):
            self.call('add_media_to_project', project_id='p1', media_id='a1')
        with self.assertRaisesRegex(s.ToolError, '停刊'):
            self.call('add_media_to_project', project_id='p1', media_id='a2')
        row = self.call('add_media_to_project', project_id='p2', media_id='a2', fields={'current_stage': '10 暂缓／结束'})
        self.assertEqual(row['media_id'], 'a2')
        self.assertEqual(row['project_id'], 'p2')

    def test_update_semantics_and_utc(self):
        result = self.call('update_project_media', project_media_id='pm1', fields={
            'next_follow_up': '2026-11-25T12:00:00+08:00', 'data_gaps': ['缺SKU确认'],
            'quoted_fee': 10.5, 'tracking_numbers': 'ABC', 'has_unread_reply': False})
        self.assertEqual(result['next_follow_up'], '2026-11-25 04:00:00')
        self.assertEqual(result['quoted_fee'], 10.5)
        result = self.call('update_project_media', project_media_id='pm1', fields={'next_follow_up': None})
        self.assertIsNone(result['next_follow_up'])

    def test_review_fields_rejected_in_every_write(self):
        for field in s.READ_ONLY | {'cBrandDecision', 'cReviewStatus', 'media_id', 'project_id', 'cLarkpWcBP5v'}:
            for tool, args in [('update_project_media', {'project_media_id': 'pm1'}),
                               ('add_media_to_project', {'project_id': 'p1', 'media_id': 'a1'})]:
                with self.subTest(field=field, tool=tool), self.assertRaisesRegex(s.ToolError, 'unknown or read-only'):
                    self.call(tool, **args, fields={field: 'forged'})
        self.assertEqual(self.http.calls, [])

    def test_data_gaps_and_due_unread(self):
        gaps = self.call('list_data_gaps', project_id='p1')
        self.assertEqual([r['id'] for r in gaps], ['pm1'])
        self.assertEqual(gaps[0]['media_website'], 'https://example.com')
        self.assertEqual(gaps[0]['next_action'], '补链接')
        due = self.call('list_due_followups', due_before='2026-11-25T00:00:00Z', project_id='p1')
        self.assertEqual([r['id'] for r in due], ['pm2', 'pm1'])
        self.assertEqual(self.call('list_due_followups', project_id='p2'), [])

    def test_coverage_associations_and_metrics(self):
        result = self.call('record_coverage', project_media_id='pm1', coverage={'name': 'Review',
            'coverage_url': 'https://example.com/review', 'published_on': '2026-11-25T12:00:00Z',
            'content_type': '产品评测', 'actual_views': 123, 'cooperation_types': ['Earned'],
            'data_nature': '后台实测', 'data_source': 'analytics'})
        self.assertEqual(result['project_id'], 'p1')
        self.assertEqual(result['media_id'], 'a1')
        self.assertEqual(result['project_media_id'], 'pm1')
        self.assertEqual(self.http.db['CPrCoverage'][0]['cLarkXjvS82G'], 123)
        with self.assertRaisesRegex(s.ToolError, 'published'):
            self.call('record_coverage', project_media_id='pm2', coverage={'name': 'No', 'coverage_url': 'https://example.com', 'published_on': '2026-11-25T12:00:00Z'})

    def test_publication_date_only_and_invalid_date(self):
        result = self.call('record_coverage', project_media_id='pm1', coverage={
            'name': 'Article', 'coverage_url': 'https://example.com/article', 'published_on': '2026-11-25'})
        self.assertEqual(result['published_on'], '2026-11-25 00:00:00')
        with self.assertRaises(s.ToolError):
            self.call('record_coverage', project_media_id='pm1', coverage={
                'name': 'Bad', 'coverage_url': 'https://example.com/bad', 'published_on': '2026-02-30'})

    def test_stream_source(self):
        row = self.call('post_stream_note', entity_type='Account', entity_id='a1', text='核验官网', source='官网 About 页面')
        self.assertIn('source: 官网 About 页面', row['post'])
        self.assertEqual(row['parent_type'], 'Account')
        self.assertEqual(row['type'], 'Post')

    def test_validation_boundaries(self):
        invalid = [
            ('list_projects', {'extra': 1}), ('get_project_rulebook', {}),
            ('get_project_rulebook', {'project_id': '../User'}),
            ('update_project_media', {'project_media_id': 'pm1', 'fields': {'follow_up_count': True}}),
            ('update_project_media', {'project_media_id': 'pm1', 'fields': {'quoted_fee': -1}}),
            ('update_project_media', {'project_media_id': 'pm1', 'fields': {'fee_currency': 'BAD'}}),
            ('update_project_media', {'project_media_id': 'pm1', 'fields': {'data_gaps': ['bad']}}),
            ('update_project_media', {'project_media_id': 'pm1', 'fields': {'next_follow_up': 'yesterday'}}),
            ('update_project_media', {'project_media_id': 'pm1', 'fields': {'next_follow_up': '2026-11-25'}}),
            ('update_project_media', {'project_media_id': 'pm1', 'fields': {'shipped_at': 'bad'}}),
            ('update_project_media', {'project_media_id': 'pm1', 'fields': {'quoted_fee': float('nan')}}),
            ('update_project_media', {'project_media_id': 'pm1', 'fields': {}}),
            ('dedupe_media', {'emails': ['bad']}),
            ('post_stream_note', {'entity_type': 'User', 'entity_id': 'u1', 'text': 'text', 'source': 'source'}),
        ]
        for tool, args in invalid:
            with self.subTest(tool=tool, args=args), self.assertRaises(s.ToolError):
                self.server.call(tool, args)
        self.assertEqual(self.http.calls, [])

    def test_http_headers_auth_and_failures(self):
        self.call('list_projects')
        req = self.http.calls[0][-1]
        self.assertEqual(req.get_header('X-api-key'), self.api.key)
        self.assertEqual(urlsplit(req.full_url).path, '/api/v1/CPrProject')
        for code in [400, 401, 403, 404, 409, 500]:
            self.http.failure = HTTPError('http://mock.test', code, 'bad', {}, None)
            with self.subTest(code=code), self.assertRaisesRegex(s.ToolError, str(code)):
                self.call('list_projects')
        self.http.failure = URLError('secret network details')
        with self.assertRaisesRegex(s.ToolError, 'Cannot reach'):
            self.call('list_projects')
        with self.assertRaisesRegex(s.ToolError, 'ESPOCRM_API_KEY'):
            s.API('http://mock.test', '').all('Account')
        self.assertIsNone(s.NoRedirect().redirect_request(None, None, 302, '', {}, 'http://evil.test'))
        with self.assertRaises(s.ToolError):
            s.API('http://user:pass@mock.test', 'key')

    def test_pagination_guards_and_bad_json(self):
        with patch.object(self.api, 'request', return_value={'list': [{'id': 'same'}], 'total': 3}):
            with self.assertRaisesRegex(s.ToolError, 'pagination'):
                self.api.all('Account')
        with patch.object(self.api, 'request', return_value={'unexpected': []}):
            with self.assertRaises(s.ToolError):
                self.api.all('Account')
        with patch.object(self.api.opener, 'open', return_value=io.BytesIO(b'not json')):
            with self.assertRaisesRegex(s.ToolError, 'invalid JSON'):
                self.api.all('Account')

    def test_rpc_initialize_list_call(self):
        def rpc(method, params=None):
            return self.server.dispatch({'jsonrpc': '2.0', 'id': 7, 'method': method, 'params': params or {}})
        result = rpc('initialize', {'protocolVersion': '2025-06-18'})
        self.assertEqual(result['result']['protocolVersion'], '2025-06-18')
        self.assertIn('tools', result['result']['capabilities'])
        self.assertEqual(rpc('initialize')['result']['protocolVersion'], '2024-11-05')
        self.assertEqual(len(rpc('tools/list')['result']['tools']), 13)
        self.assertEqual(rpc('ping')['result'], {})
        result = rpc('tools/call', {'name': 'get_project_rulebook', 'arguments': {'project_id': 'p1'}})['result']
        self.assertFalse(result['isError'])
        self.assertEqual(json.loads(result['content'][0]['text'])['brand'], 'Brand')
        for method in ['notifications/initialized', 'notifications/cancelled']:
            self.assertIsNone(self.server.dispatch({'jsonrpc': '2.0', 'method': method}))
        self.assertEqual(rpc('tools/call', {'name': 'unknown'})['error']['code'], -32602)
        for params in [{'name': 'get_project_rulebook'},
                       {'name': 'update_project_media', 'arguments': {'project_media_id': 'pm1', 'fields': {'brand_decision': '已通过'}}}]:
            self.assertTrue(rpc('tools/call', params)['result']['isError'])

    def test_rpc_errors(self):
        for req in [[], 1, {}, {'jsonrpc': '1.0', 'method': 'ping'}, {'jsonrpc': '2.0', 'id': [], 'method': 'ping'}]:
            self.assertEqual(self.server.dispatch(req)['error']['code'], -32600)
        for method, params, code in [('missing', {}, -32601), ('ping', [], -32602), ('tools/call', {'name': 1}, -32602)]:
            self.assertEqual(self.server.dispatch({'jsonrpc': '2.0', 'id': 0, 'method': method, 'params': params})['error']['code'], code)

    def test_transports_full_flow(self):
        messages = [dict(jsonrpc='2.0', id=1, method='initialize', params={'protocolVersion': '2024-11-05'}),
                    dict(jsonrpc='2.0', method='notifications/initialized'),
                    dict(jsonrpc='2.0', id=2, method='tools/list'),
                    dict(jsonrpc='2.0', id=3, method='tools/call', params={'name': 'list_projects'}),
                    dict(jsonrpc='2.0', id=4, method='ping')]
        for framed in [False, True]:
            wire = b''.join(frame(json.dumps(m, ensure_ascii=False).encode(), framed) for m in messages)
            output = io.BytesIO()
            self.assertEqual(s.serve(io.BytesIO(wire), output, self.server), 0)
            output.seek(0)
            replies = []
            while True:
                message = s.read_message(output)
                if message is None:
                    break
                self.assertEqual(message[0], framed)
                replies.append(json.loads(message[1]))
            self.assertEqual([r['id'] for r in replies], [1, 2, 3, 4])
            self.assertFalse(replies[2]['result']['isError'])

    def test_unicode_byte_length_mixed_protocol_parse_errors(self):
        request = {'jsonrpc': '2.0', 'id': '中文', 'method': 'ping'}
        output = io.BytesIO()
        wire = frame(json.dumps(request, ensure_ascii=False).encode(), True) + b'{oops}\nNaN\n'
        s.serve(io.BytesIO(wire), output, self.server)
        output.seek(0)
        self.assertEqual(json.loads(s.read_message(output)[1])['id'], '中文')
        self.assertEqual(json.loads(s.read_message(output)[1])['error']['code'], -32700)
        self.assertEqual(json.loads(s.read_message(output)[1])['error']['code'], -32700)

    def test_invalid_frames(self):
        for raw in [b'Content-Length: -1\r\n\r\n', b'Content-Length: x\n\n',
                    b'Content-Length: 50\r\n\r\n{}', b'Content-Type: test\r\n\r\n{}',
                    b'Content-Length: 2\r\nContent-Length: 2\r\n\r\n{}',
                    b'Content-Length: 999999999\r\n\r\n', b'x' * (s.MAX_MESSAGE + 1)]:
            with self.subTest(raw=raw[:70]), self.assertRaises(s.ToolError):
                s.read_message(io.BytesIO(raw))

    def test_social_creator_normalization_and_non_colliding_upserts(self):
        cases = [
            ('https://www.youtube.com/@TechCreator/videos?sub_confirmation=1', 'youtube.com/@techcreator'),
            ('https://m.youtube.com/channel/UC12345AbCdEf/about', 'youtube.com/channel/uc12345abcdef'),
            ('https://youtube.com/c/MyChannel/featured', 'youtube.com/c/mychannel'),
            ('https://www.instagram.com/Creator.Name/?hl=en', 'instagram.com/creator.name'),
            ('https://www.tiktok.com/@GadgetKing/video/73123456789', 'tiktok.com/@gadgetking'),
            ('https://twitter.com/TechReviewer/status/12345', 'x.com/techreviewer'),
            ('https://mobile.x.com/TechReviewer/', 'x.com/techreviewer'),
            ('https://www.twitch.tv/streamer_one/about', 'twitch.tv/streamer_one'),
            ('https://www.facebook.com/TechPageDE/posts/123', 'facebook.com/techpagede'),
            ('https://space.bilibili.com/12345678/video', 'space.bilibili.com/12345678'),
            ('https://www.xiaohongshu.com/user/profile/5f8a1b2c3d4e', 'xiaohongshu.com/user/profile/5f8a1b2c3d4e'),
            ('https://www.linkedin.com/in/jane-doe-pr/', 'linkedin.com/in/jane-doe-pr'),
            ('https://open.spotify.com/show/4rOoJ6Egrf8K2IrywzwOMk?si=abc', 'open.spotify.com/show/4rooj6egrf8k2irywzwomk'),
            ('https://podcasts.apple.com/de/podcast/my-show/id1234567890', 'podcasts.apple.com/id1234567890'),
            ('https://old.reddit.com/user/TechMod/comments', 'reddit.com/u/techmod'),
            ('https://creator.substack.com/p/post-1', 'creator.substack.com'),
        ]
        for raw, expected in cases:
            with self.subTest(raw=raw):
                self.assertEqual(s.normalize_domain(raw), expected)

        for invalid_social in [
            'https://www.youtube.com',
            'https://www.youtube.com/watch?v=uF4cCp4X_IQ',
            'https://www.instagram.com/reel/abc123/',
            'https://www.tiktok.com/',
            'https://twitter.com/explore',
        ]:
            with self.subTest(invalid_social=invalid_social), self.assertRaisesRegex(s.ToolError, 'creator channel/profile'):
                s.normalize_domain(invalid_social)

        # Two YouTube creators coexist independently without overwriting or colliding
        first = self.call('upsert_media_and_contact',
                          media={'name': 'Creator A', 'website': 'https://www.youtube.com/@CreatorA/videos', 'primary_platform': 'YouTube', 'follower_count': 120000},
                          contact={'email': 'a@creatora.tv'})
        second = self.call('upsert_media_and_contact',
                           media={'name': 'Creator B', 'website': 'https://youtube.com/@CreatorB', 'primary_platform': 'YouTube', 'follower_count': 80000},
                           contact={'email': 'b@creatorb.tv'})
        self.assertNotEqual(first['media']['id'], second['media']['id'])
        self.assertEqual(first['media']['normalized_domain'], 'youtube.com/@creatora')
        self.assertEqual(second['media']['normalized_domain'], 'youtube.com/@creatorb')

        # Re-upserting Creator A via mobile URL updates Creator A idempotently
        again = self.call('upsert_media_and_contact',
                          media={'name': 'Creator A Updated', 'website': 'https://m.youtube.com/@creatora/about'})
        self.assertEqual(again['media']['id'], first['media']['id'])
        dedupe = self.call('dedupe_media', website='https://youtube.com/@CreatorA')
        self.assertEqual([m['media']['id'] for m in dedupe['matches']], [first['media']['id']])

    def test_list_project_media_and_review_revision_note(self):
        # Add review preparation and revision note to pm2 (stage 03 -> 04 ready for review)
        updated = self.call('update_project_media', project_media_id='pm2', fields={
            'current_stage': '04 登记与审核',
            'cooperation_mode': '付费合作',
            'review_materials_url': 'https://youtube.com/@creatora',
            'review_format': 'YouTube 深度开箱视频',
            'review_brief': '德语区精准受众',
            'review_revision_note': '已补充最新报价和频道受众截图',
        })
        self.assertEqual(updated['review_revision_note'], '已补充最新报价和频道受众截图')

        # Mark pm3 with brand_decision = 需补充资料 for filtering
        self.http.db['CPrProjectMedia'].append({
            'id': 'pm4', 'prProjectId': 'p1', 'mediaId': 'a1', 'name': 'Creator Needs Info',
            'cCurrentStage': '04 登记与审核', 'cBrandDecision': '需补充资料', 'cReviewStatus': '需补充资料',
            'cReviewDecisionReason': '请补报价', 'cReviewMaterialsUrl': 'https://example.com/kit',
            'cReviewFormat': '测评', 'cReviewBrief': '推荐理由',
        })

        ready = self.call('list_project_media', project_id='p1', ready_for_review=True)
        self.assertEqual({r['id'] for r in ready['items']}, {'pm2', 'pm4'})
        self.assertEqual(ready['total'], 2)
        self.assertEqual(ready['returned'], 2)
        self.assertEqual(ready['items'][0]['media_website'], 'https://example.com')

        needs = self.call('list_project_media', project_id='p1', brand_decision='需补充资料')
        self.assertEqual([r['id'] for r in needs['items']], ['pm4'])
        self.assertEqual(needs['items'][0]['review_decision_reason'], '请补报价')

        by_search = self.call('list_project_media', project_id='p1', search='德语区 截图', limit=1)
        self.assertEqual(by_search['total'], 1)
        self.assertEqual(by_search['returned'], 1)
        self.assertEqual(by_search['items'][0]['id'], 'pm2')

    def test_v140_media_and_contact_profile_fields(self):
        saved = self.call(
            'upsert_media_and_contact',
            media={
                'name': 'SmartHomeDaily',
                'website': 'https://smarthomedaily.example.com',
                'media_scope_type': '综合型媒体',
                'vertical_categories': ['智能家居', '3C/消费电子'],
                'media_bio': '覆盖智能家居与消费电子评测的综合科技媒体。',
                'media_tier': 'Tier 1B',
                'monthly_visits': 1500000,
            },
            contact={
                'email': 'alex@smarthomedaily.example.com',
                'last_name': 'Alex Rivera',
                'contact_type': '个人编辑/记者',
                'editorial_role': 'Freelancer',
                'title': 'Senior Smart Home & Garden Contributor',
                'editorial_department': 'Smart Home Desk',
                'beats': ['Smart Home（智能家居）', 'Gardening & Outdoor（园艺户外）'],
                'location': 'London, UK',
                'languages': ['英语'],
                'editor_bio': '长期撰稿智能家居与园艺设备深度评测。',
                'recent_articles': 'https://smarthomedaily.example.com/best-robot-mowers',
                'author_page_url': 'https://muckrack.com/alex-rivera',
            },
        )
        self.assertEqual(saved['media']['media_tier'], 'Tier 1B')
        self.assertEqual(saved['media']['media_scope_type'], '综合型媒体')
        self.assertEqual(saved['media']['vertical_categories'], ['智能家居', '3C/消费电子'])
        self.assertEqual(saved['contact']['editorial_role'], 'Freelancer')
        self.assertEqual(saved['contact']['beats'], ['Smart Home（智能家居）', 'Gardening & Outdoor（园艺户外）'])
        self.assertEqual(saved['contact']['author_page_url'], 'https://muckrack.com/alex-rivera')

        # Reject invalid tier / role enums cleanly
        with self.assertRaises(s.ToolError):
            self.call('upsert_media_and_contact', media={
                'name': 'BadTier', 'website': 'https://badtier.example.com', 'media_tier': 'Tier 99',
            })
        with self.assertRaises(s.ToolError):
            self.call('upsert_media_and_contact',
                      media={'name': 'BadRole', 'website': 'https://badrole.example.com'},
                      contact={'email': 'x@badrole.example.com', 'editorial_role': 'UnknownRole'})

    def test_enrich_bulk_and_list_preslice_avoid_n_plus_1(self):
        for i in range(15):
            aid = f'bulk-acc-{i}'
            self.http.db['Account'].append({
                'id': aid, 'name': f'Bulk Media {i}', 'website': f'https://bulk{i}.example.com',
                'cNormalizedDomain': f'bulk{i}.example.com', 'cMediaTier': 'Tier 2',
            })
            pmid = f'bulk-pm-{i}'
            self.http.db['CPrProjectMedia'].append({
                'id': pmid, 'name': f'Bulk PM {i}', 'prProjectId': 'p1', 'mediaId': aid,
                'cCurrentStage': '01 候选媒体', 'modifiedAt': f'2026-12-{10 + i:02d} 00:00:00',
            })
        self.http.calls.clear()
        res = self.call('list_project_media', project_id='p1', limit=3)
        self.assertEqual(res['returned'], 3)
        acc_gets = [ident for m, scope, ident, _, _ in self.http.calls if m == 'GET' and scope == 'Account' and ident]
        self.assertLessEqual(len(acc_gets), 3)

        self.http.calls.clear()
        res_search = self.call('list_project_media', project_id='p1', search='bulk14')
        self.assertEqual(res_search['returned'], 1)
        acc_single_gets = [ident for m, scope, ident, _, _ in self.http.calls if m == 'GET' and scope == 'Account' and ident]
        self.assertEqual(len(acc_single_gets), 0)

    def test_submit_for_review_and_record_brand_decision(self):
        with patch.object(self.api, 'request', return_value={'submitted': [{'id': 'pm1', 'name': 'Example'}], 'skipped': []}) as mock_req:
            out = self.call('submit_for_review', project_media_ids=['pm1'])
            self.assertEqual(len(out['submitted']), 1)
            mock_req.assert_called_once_with('POST', 'PrReview/media/batch', {'action': 'batchSubmit', 'ids': ['pm1']})

        with self.assertRaises(s.ToolError):
            self.call('submit_for_review', project_media_ids=[])

        with patch.object(self.api, 'request', return_value={'id': 'sub1', 'status': 'approved'}) as mock_req, \
             patch.object(self.api, 'get', return_value={'id': 'pm1', 'cBrandDecision': '已通过', 'cReviewStatus': '已通过', 'cCurrentStage': '05 合作条件确认'}):
            out = self.call('record_brand_decision', project_media_id='pm1', decision='已通过', reason='甲方飞书确认', decided_by='Leanne')
            self.assertEqual(out['submission']['status'], 'approved')
            self.assertEqual(out['project_media']['brand_decision'], '已通过')
            mock_req.assert_called_once_with(
                'POST',
                'PrReview/media/pm1',
                {'action': 'decide', 'decision': 'approved', 'reason': '甲方飞书确认', 'actorName': 'Leanne'},
            )

    def test_subprocess_stdout_protocol_only(self):
        payload = b'{"jsonrpc":"2.0","id":1,"method":"initialize"}\n'
        env = {**os.environ, 'ESPOCRM_API_KEY': ''}
        result = subprocess.run([sys.executable, '-B', str(Path(s.__file__))], input=payload, capture_output=True, env=env, timeout=10)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(json.loads(result.stdout)['result']['serverInfo']['name'], 'pr-agent')
        self.assertEqual(result.stderr, b'')


def frame(payload, framed):
    return (f'Content-Length: {len(payload)}\r\n\r\n'.encode() + payload) if framed else payload + b'\n'


if __name__ == '__main__':
    unittest.main()
