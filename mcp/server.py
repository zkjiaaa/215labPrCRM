#!/usr/bin/env python3
"""Dependency-free PR Agent MCP stdio server. Stdout is reserved for RPC."""
import datetime as dt
import difflib
import json
import math
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

# Public names are deliberately independent of the historical Feishu field IDs.
MAPS = {
    'CPrProject': dict(status='cLarkpWcBP5v', brand='cLarkdLoFUgH',
        target_markets='cLarkKxpMRDb', target_count='cLarkZf0Q82k'),
    'Account': dict(languages='cLark9ykX5oR', media_types='cLarkAQnXgIy',
        content_focus='cLarkM7OPIEA', audience='cLarkCqbd5WB', source_notes='cLarkBN3e52P',
        last_verified_at='cLarkUfkB34N', profile_status='cLarkIKUDIy7', market='cMarket',
        monthly_visits='cMonthlyVisits', media_status='cMediaStatus'),
    'Contact': dict(editorial_beat='cEditorialBeat', title='title'),
    'CPrProjectMedia': dict(current_stage='cCurrentStage', waiting_on='cWaitingOn',
        next_action='cNextAction', next_follow_up='cNextFollowUp', sample_status='cSampleStatus',
        publication_status='cPublicationStatus', brand_decision='cBrandDecision', review_status='cReviewStatus',
        competitor_coverage='cCompetitorCoverage', legacy_media_tier='cLegacyMediaTier',
        reference_cooperation_modes='cReferenceCooperationModes'),
    'CPrCoverage': dict(published_on='cPublishedOn', coverage_url='cCoverageUrl',
        content_type='cLarkF3QGSsq', cooperation_types='cLarkmMv9FvN', sentiment='cLarkJaoQFVx',
        estimated_views='cLark2ke44uE', actual_reads='cLarkk3Ct3Kr', actual_views='cLarkXjvS82G',
        engagement='cLark7Ob2HcC', data_nature='cLarkZsTj1Aj'),
    'Note': dict(post='post', parent_type='parentType', parent_id='parentId', type='type'),
}
COMMON = dict(id='id', name='name', description='description', created_at='createdAt',
    modified_at='modifiedAt', website='website', parent_id='parentId', parent_name='parentName',
    media_id='mediaId', media_name='mediaName', project_id='prProjectId', project_name='prProjectName',
    project_media_id='projectMediaId', account_id='accountId', account_name='accountName',
    email='emailAddress', email_addresses='emailAddressData', first_name='firstName', last_name='lastName')
READ_ONLY = {'brand_decision', 'review_status', 'review_submission_id', 'review_decision_reason',
             'review_decision_at', 'review_submitted_at'}
# Field specifications: (type, enum/format optional). Extension fields are included below.
SPECS = {
    'Account': {'name': {'type': 'string', 'minLength': 1}, 'website': {'type': 'string'},
        'description': {'type': 'string'}, 'parent_id': {'type': 'string', 'minLength': 1},
        'languages': {'type': 'array', 'items': {'type': 'string'}},
        'media_types': {'type': 'array', 'items': {'type': 'string'}},
        'market': {'type': 'array', 'items': {'type': 'string'}},
        **{k: {'type': 'string'} for k in ['content_focus', 'audience', 'source_notes', 'last_verified_at', 'profile_status']},
        'monthly_visits': {'type': 'number', 'minimum': 0},
        'media_status': {'type': 'string', 'enum': ['正常运营', '停刊', '待核实']}},
    'Contact': {**{k: {'type': 'string'} for k in ['first_name', 'last_name', 'title', 'editorial_beat', 'description']},
        'email': {'type': 'string', 'format': 'email'}},
    'CPrProjectMedia': {**{k: {'type': 'string'} for k in ['name', 'description', 'next_action', 'waiting_on', 'sample_status', 'publication_status', 'competitor_coverage', 'legacy_media_tier']},
        'next_follow_up': {'type': ['string', 'null'], 'format': 'date-time'},
        'reference_cooperation_modes': {'type': 'array', 'items': {'type': 'string'}},
        'current_stage': {'type': 'string', 'enum': ['01 候选媒体', '02 等待回复', '03 沟通中', '04 登记与审核', '05 合作条件确认', '06 已确认合作', '07 寄样运输中', '08 测评与待发布', '09 已上线', '10 暂缓／结束']}},
    'CPrCoverage': {**{k: {'type': 'string'} for k in ['name', 'description', 'content_type', 'sentiment', 'data_nature']},
        'published_on': {'type': 'string', 'format': 'date-or-date-time', 'description': 'Publication date (YYYY-MM-DD) or UTC/ISO datetime.'},
        'coverage_url': {'type': 'string', 'format': 'uri'},
        'cooperation_types': {'type': 'array', 'items': {'type': 'string'}},
        **{k: {'type': 'number', 'minimum': 0} for k in ['estimated_views', 'actual_reads', 'actual_views', 'engagement']}},
}

EXTENSION_MAPS = {'Account': {'entity_type': 'cEntityType',
             'media_scope_type': 'cMediaScopeType',
             'vertical_categories': 'cVerticalCategories',
             'media_bio': 'cMediaBio',
             'media_tier': 'cMediaTier',
             'normalized_domain': 'cNormalizedDomain',
             'alias_domains': 'cAliasDomains',
             'outreach_policy': 'cOutreachPolicy',
             'primary_platform': 'cPrimaryPlatform',
             'follower_count': 'cFollowerCount',
             'avg_views': 'cAvgViews',
             'last_active_date': 'cLastActiveDate',
             'traffic_metric_type': 'cTrafficMetricType',
             'traffic_scope': 'cTrafficScope',
             'traffic_period': 'cTrafficPeriod',
             'traffic_source_type': 'cTrafficSourceType'},
 'Contact': {'contact_type': 'cContactType',
             'editorial_role': 'cEditorialRole',
             'editorial_department': 'cEditorialDepartment',
             'beats': 'cBeats',
             'location': 'cLocation',
             'languages': 'cLanguages',
             'editor_bio': 'cEditorBio',
             'recent_articles': 'cRecentArticles',
             'author_page_url': 'cAuthorPageUrl',
             'contact_reachability': 'cContactReachability',
             'do_not_contact': 'cDoNotContact'},
 'CPrProject': {'start_date': 'cStartDate',
                'end_date': 'cEndDate',
                'competitor_brands': 'cCompetitorBrands',
                'competitor_products': 'cCompetitorProducts',
                'crowdfunding_url': 'cCrowdfundingUrl',
                'crowdfunding_note': 'cCrowdfundingNote',
                'allowed_channels': 'cAllowedChannels',
                'blocked_channels': 'cBlockedChannels',
                'min_monthly_visits': 'cMinMonthlyVisits',
                'min_followers': 'cMinFollowers',
                'min_avg_views': 'cMinAvgViews',
                'paid_policy': 'cPaidPolicy',
                'default_sample_policy': 'cDefaultSamplePolicy',
                'sender_email': 'cSenderEmail',
                'sender_name': 'cSenderName',
                'product_sku_catalog': 'cProductSkuCatalog',
                'fact_sheet_url': 'cFactSheetUrl',
                'rulebook_summary': 'cRulebookSummary'},
 'CPrProjectMedia': {'cooperation_mode': 'cCooperationMode',
                     'first_contact_date': 'cFirstContactDate',
                     'last_contact_date': 'cLastContactDate',
                     'follow_up_count': 'cFollowUpCount',
                     'delivery_issue': 'cDeliveryIssue',
                     'data_gaps': 'cDataGaps',
                     'reconsideration_status': 'cReconsiderationStatus',
                     'project_exclusion_reason': 'cProjectExclusionReason',
                     'confirmed_at': 'cConfirmedAt',
                     'count_in_cooperation': 'cCountInCooperation',
                     'has_unread_reply': 'cHasUnreadReply',
                     'sample_sku': 'cSampleSku',
                     'sample_retention': 'cSampleRetention',
                     'shipping_recipient': 'cShippingRecipient',
                     'shipping_address': 'cShippingAddress',
                     'shipping_carrier': 'cShippingCarrier',
                     'tracking_numbers': 'cTrackingNumbers',
                     'shipped_at': 'cShippedAt',
                     'delivered_at': 'cDeliveredAt',
                     'expected_publish_window': 'cExpectedPublishWindow',
                     'embargo_date': 'cEmbargoDate',
                     'quoted_fee': 'cQuotedFee',
                     'fee_currency': 'cFeeCurrency',
                     'deliverables': 'cDeliverables',
                     'usage_rights': 'cUsageRights',
                     'exclusivity_terms': 'cExclusivityTerms',
                     'approved_budget': 'cApprovedBudget',
                     'payment_status': 'cPaymentStatus',
                     'affiliate_platform': 'cAffiliatePlatform',
                     'affiliate_account_id': 'cAffiliateAccountId',
                     'commission_rate': 'cCommissionRate',
                     'promo_code': 'cPromoCode',
                     'promo_code_expires_at': 'cPromoCodeExpiresAt',
                     'tracking_url': 'cTrackingUrl',
                     'waiting_on': 'cWaitingOn',
                     'review_materials_url': 'cReviewMaterialsUrl',
                     'review_format': 'cReviewFormat',
                     'review_brief': 'cReviewBrief',
                     'review_revision_note': 'cReviewRevisionNote',
                     'review_submission_id': 'cReviewSubmissionId',
                     'review_decision_reason': 'cReviewDecisionReason',
                     'review_decision_at': 'cReviewDecisionAt',
                     'review_submitted_at': 'cReviewSubmittedAt',
                     'brand_decision': 'cBrandDecision',
                     'review_status': 'cReviewStatus'}}
EXTENSION_SPECS = {'Account': {'entity_type': {'type': 'string', 'enum': ['编辑网站', '社媒创作者', '混合媒体', '出版集团或MCN代理']},
             'media_scope_type': {'type': 'string',
                                  'enum': ['综合型媒体', '垂类专业媒体', '评测与导购媒体', '商业与行业媒体', '个人/社媒创作者']},
             'vertical_categories': {'type': 'array',
                                     'items': {'type': 'string',
                                               'enum': ['智能家居', '3C/消费电子', '家居装修', '园艺户外', '厨电家电',
                                                        '游戏电竞', '生活方式', '储能/新能源', '数码摄影', '科技新闻',
                                                        '母婴/宠物', '其他']}},
             'media_bio': {'type': 'string'},
             'media_tier': {'type': 'string',
                            'enum': ['Tier 1A', 'Tier 1B', 'Tier 2', 'Tier 2B', 'Tier 2C', 'Tier 3', '待评估']},
             'normalized_domain': {'type': 'string', 'maxLength': 255},
             'alias_domains': {'type': 'string'},
             'outreach_policy': {'type': 'string',
                                 'enum': ['允许主动建联', '仅限合作邀请', '明确拒收主动PR', '需人工核实']},
             'primary_platform': {'type': 'string',
                                  'enum': ['Website',
                                           'YouTube',
                                           'Instagram',
                                           'TikTok',
                                           'Podcast',
                                           'Multi-platform']},
             'follower_count': {'type': 'integer', 'minimum': 0},
             'avg_views': {'type': 'integer', 'minimum': 0},
             'last_active_date': {'type': 'string', 'format': 'date'},
             'traffic_metric_type': {'type': 'string', 'enum': ['Visits', 'UV', 'PV', '未注明']},
             'traffic_scope': {'type': 'string', 'enum': ['单站', '集团', '含App', '未注明']},
             'traffic_period': {'type': 'string', 'maxLength': 64},
             'traffic_source_type': {'type': 'string', 'enum': ['媒体自报', '官方认证', '第三方估算', '未注明']}},
 'Contact': {'contact_type': {'type': 'string', 'enum': ['个人编辑/记者', '编辑部门/公共入口']},
             'editorial_role': {'type': 'string',
                                'enum': ['Editor', 'Senior Editor', 'Editor-in-Chief', 'Managing Editor',
                                         'Freelancer', 'Staff Writer / Reporter', 'Reviewer / Tester',
                                         'Contributing Editor', 'Editorial Desk', 'Creator / Host',
                                         'PR / Partnerships', 'Other']},
             'editorial_department': {'type': 'string', 'maxLength': 150},
             'beats': {'type': 'array',
                       'items': {'type': 'string',
                                 'enum': ['Smart Home（智能家居）', 'Home Improvement（家居装修）',
                                          'Gardening & Outdoor（园艺户外）', 'Gaming（游戏）',
                                          '3C / Consumer Tech（消费电子）', 'Home Appliances（家电厨电）',
                                          'Reviews & Testing（产品评测）', 'Buying Guides & Deals（导购/折扣）',
                                          'Energy & Sustainability（能源环保）', 'Lifestyle（生活方式）',
                                          'Tech News（科技资讯）', 'AI & Software（AI与软件）', 'Other']}},
             'location': {'type': 'string', 'maxLength': 150},
             'languages': {'type': 'array',
                           'items': {'type': 'string',
                                     'enum': ['英语', '德语', '法语', '意大利语', '西班牙语', '日语', '中文', '荷兰语', '其他']}},
             'editor_bio': {'type': 'string'},
             'recent_articles': {'type': 'string'},
             'author_page_url': {'type': 'string', 'maxLength': 1024, 'format': 'uri'},
             'contact_reachability': {'type': 'string',
                                      'enum': ['可达', '退信硬失败', '入口无效', '退订拒联', '待核实']},
             'do_not_contact': {'type': 'boolean'}},
 'CPrProject': {'start_date': {'type': 'string', 'format': 'date'},
                'end_date': {'type': 'string', 'format': 'date'},
                'competitor_brands': {'type': 'string'},
                'competitor_products': {'type': 'string'},
                'crowdfunding_url': {'type': 'string', 'maxLength': 1024, 'format': 'uri'},
                'crowdfunding_note': {'type': 'string', 'maxLength': 255},
                'allowed_channels': {'type': 'array',
                                     'items': {'type': 'string',
                                               'enum': ['网站编辑媒体',
                                                        'YouTube',
                                                        'Instagram',
                                                        'TikTok',
                                                        'Podcast',
                                                        'Blog',
                                                        'Deal/导购']}},
                'blocked_channels': {'type': 'array',
                                     'items': {'type': 'string',
                                               'enum': ['网站编辑媒体',
                                                        'YouTube',
                                                        'Instagram',
                                                        'TikTok',
                                                        'Podcast',
                                                        'Blog',
                                                        'Deal/导购']}},
                'min_monthly_visits': {'type': 'integer', 'minimum': 0},
                'min_followers': {'type': 'integer', 'minimum': 0},
                'min_avg_views': {'type': 'integer', 'minimum': 0},
                'paid_policy': {'type': 'string', 'enum': ['严禁付费', '优先免费（付费可人工复核谈免）', '仅评估报价', '允许预算内付费']},
                'default_sample_policy': {'type': 'string',
                                          'enum': ['永久留样且我方包物流', '需退回', '按单家确认', '不涉及样机']},
                'sender_email': {'type': 'string', 'maxLength': 255},
                'sender_name': {'type': 'string', 'maxLength': 100},
                'product_sku_catalog': {'type': 'string'},
                'fact_sheet_url': {'type': 'string', 'maxLength': 1024, 'format': 'uri'},
                'rulebook_summary': {'type': 'string'}},
 'CPrProjectMedia': {'cooperation_mode': {'type': 'string',
                                          'enum': ['免费独立测评', '样机置换', '付费合作', '联盟分销', '混合模式']},
                     'first_contact_date': {'type': 'string', 'format': 'date-time'},
                     'last_contact_date': {'type': 'string', 'format': 'date-time'},
                     'follow_up_count': {'type': 'integer', 'minimum': 0},
                     'delivery_issue': {'type': 'string', 'enum': ['正常', '退信硬失败', '入口无效', '需核实']},
                     'data_gaps': {'type': 'array',
                                   'items': {'type': 'string',
                                             'enum': ['缺流量口径',
                                                      '缺受众画像',
                                                      '缺Media Kit',
                                                      '缺收件地址',
                                                      '缺SKU确认',
                                                      '缺报价或权益',
                                                      '缺上线链接']}},
                     'reconsideration_status': {'type': 'string',
                                                'enum': ['无', '可补证复议', '补证中', '已提交复议']},
                     'project_exclusion_reason': {'type': 'string'},
                     'confirmed_at': {'type': 'string', 'format': 'date-time'},
                     'count_in_cooperation': {'type': 'boolean'},
                     'has_unread_reply': {'type': 'boolean'},
                     'sample_sku': {'type': 'string', 'maxLength': 255},
                     'sample_retention': {'type': 'string', 'enum': ['永久留样', '需退回', '不涉及样机']},
                     'shipping_recipient': {'type': 'string', 'maxLength': 255},
                     'shipping_address': {'type': 'string'},
                     'shipping_carrier': {'type': 'string', 'maxLength': 100},
                     'tracking_numbers': {'type': 'string'},
                     'shipped_at': {'type': 'string', 'format': 'date'},
                     'delivered_at': {'type': 'string', 'format': 'date'},
                     'expected_publish_window': {'type': 'string', 'maxLength': 120},
                     'embargo_date': {'type': 'string', 'format': 'date'},
                     'quoted_fee': {'type': 'number', 'minimum': 0},
                     'fee_currency': {'type': 'string', 'enum': ['EUR', 'USD', 'GBP', 'CNY']},
                     'deliverables': {'type': 'string'},
                     'usage_rights': {'type': 'string'},
                     'exclusivity_terms': {'type': 'string', 'maxLength': 255},
                     'approved_budget': {'type': 'number', 'minimum': 0},
                     'payment_status': {'type': 'string',
                                        'enum': ['无需付款', '待核准', '已核准待付', '部分已付', '已结清']},
                     'affiliate_platform': {'type': 'string', 'maxLength': 100},
                     'affiliate_account_id': {'type': 'string', 'maxLength': 120},
                     'commission_rate': {'type': 'string', 'maxLength': 64},
                     'promo_code': {'type': 'string', 'maxLength': 100},
                     'promo_code_expires_at': {'type': 'string', 'format': 'date'},
                     'tracking_url': {'type': 'string', 'maxLength': 1024, 'format': 'uri'},
                     'review_materials_url': {'type': 'string', 'maxLength': 1024, 'format': 'uri'},
                     'review_format': {'type': 'string', 'maxLength': 220},
                     'review_brief': {'type': 'string', 'maxLength': 4000},
                     'review_revision_note': {'type': 'string', 'maxLength': 2000}}}
# Historical Contact/Coverage fields retained by the migration (verified labels).
MAPS['Contact'].update(dict(social_media='cLarkBIjcNSi', contact_preferences='cLarkGlte3tO',
    preferred_channel='cLarkP5WmqAt', relationship_temperature='cLarkPW4XQQ3',
    last_verified_at='cLarkRrqhafy', phone='cLarkhpyH9Yw', source_email_notes='cLarknFuKE7i',
    profile_url='cLarkvqjE2vq'))
MAPS['CPrCoverage'].update(dict(referral_visits='cLark08yjTlI', quality_score='cLark2R8aIXP',
    contains_product_link='cLark5vcODD4', metric_period='cLarkVt3gL0o', notes='cLarkdCbyVdW',
    pitch_angles='cLarkhfp8YLo', brand_in_title='cLarkk46WGip', contains_key_messages='cLarkrDxzbkU',
    actual_cost='cLarkrugxQAf', conversions='cLarksd5tYVA', data_source='cLarkusWp0Pk'))
for _field in ['social_media', 'contact_preferences', 'preferred_channel', 'relationship_temperature',
               'phone', 'source_email_notes', 'profile_url']:
    SPECS['Contact'][_field] = {'type': 'string'}
SPECS['Contact']['last_verified_at'] = {'type': 'string', 'format': 'date-time'}
SPECS['Account']['last_verified_at']['format'] = 'date-time'
for _field in ['referral_visits', 'quality_score', 'actual_cost', 'conversions']:
    SPECS['CPrCoverage'][_field] = {'type': 'number', 'minimum': 0}
for _field in ['contains_product_link', 'brand_in_title', 'contains_key_messages']:
    SPECS['CPrCoverage'][_field] = {'type': 'boolean'}
for _field in ['metric_period', 'notes', 'data_source']:
    SPECS['CPrCoverage'][_field] = {'type': 'string'}
SPECS['CPrCoverage']['pitch_angles'] = {'type': 'array', 'items': {'type': 'string'}}

for _scope in MAPS:
    MAPS[_scope] = {**COMMON, **MAPS[_scope], **EXTENSION_MAPS.get(_scope, {})}
for _scope in SPECS:
    SPECS[_scope].update(EXTENSION_SPECS.get(_scope, {}))
# These timestamps are read-only results, even when metadata omits the type.
for _field in READ_ONLY:
    SPECS['CPrProjectMedia'].pop(_field, None)


class ToolError(Exception):
    """Safe actionable error for the agent."""


SOCIAL_HOST_ALIASES = {
    'm.youtube.com': 'youtube.com',
    'music.youtube.com': 'youtube.com',
    'm.instagram.com': 'instagram.com',
    'm.tiktok.com': 'tiktok.com',
    'twitter.com': 'x.com',
    'mobile.twitter.com': 'x.com',
    'mobile.x.com': 'x.com',
    'm.twitch.tv': 'twitch.tv',
    'm.facebook.com': 'facebook.com',
    'fb.com': 'facebook.com',
    'old.reddit.com': 'reddit.com',
}
SOCIAL_CREATOR_HOSTS = {
    'youtube.com', 'instagram.com', 'tiktok.com', 'x.com', 'twitch.tv',
    'facebook.com', 'space.bilibili.com', 'xiaohongshu.com', 'linkedin.com',
    'medium.com', 'linktr.ee', 'open.spotify.com', 'podcasts.apple.com', 'reddit.com',
}


def _single_segment_key(host, segment, reserved):
    if not segment or segment in reserved:
        return None
    return f'{host}/{segment}'


def _extract_social_creator_key(host, path):
    segments = [urllib.parse.unquote(seg).lower() for seg in path.strip('/').split('/') if seg]
    if not segments:
        return None
    first = segments[0]
    second = segments[1] if len(segments) > 1 else ''
    third = segments[2] if len(segments) > 2 else ''

    if host == 'youtube.com':
        if first.startswith('@') and len(first) > 1:
            return f'youtube.com/{first}'
        if first in ('channel', 'c', 'user') and second:
            return f'youtube.com/{first}/{second}'
        return _single_segment_key('youtube.com', first, {
            'watch', 'shorts', 'playlist', 'results', 'feed', 'embed', 'live',
            'gaming', 'hashtag', 'post', 'redirect', 'clip', 'channel', 'c', 'user',
        })
    if host == 'instagram.com':
        return _single_segment_key('instagram.com', first, {
            'p', 'reel', 'reels', 'stories', 'explore', 'accounts', 'tv', 'direct', 'about', 'developer',
        })
    if host == 'tiktok.com':
        return f'tiktok.com/{first}' if first.startswith('@') and len(first) > 1 else None
    if host == 'x.com':
        return _single_segment_key('x.com', first, {
            'home', 'explore', 'search', 'i', 'intent', 'hashtag', 'settings', 'compose',
            'messages', 'notifications', 'share', 'tos', 'privacy',
        })
    if host == 'twitch.tv':
        return _single_segment_key('twitch.tv', first, {
            'videos', 'directory', 'downloads', 'settings', 'jobs', 'p', 'search', 'subscriptions',
        })
    if host == 'facebook.com':
        if first == 'groups' and second:
            return f'facebook.com/groups/{second}'
        return _single_segment_key('facebook.com', first, {
            'watch', 'reel', 'reels', 'groups', 'events', 'marketplace', 'share',
            'sharer.php', 'profile.php', 'photo', 'photos', 'story.php', 'permalink.php',
            'login', 'pages', 'gaming',
        })
    if host == 'space.bilibili.com':
        return f'space.bilibili.com/{first}' if re.fullmatch(r'[0-9]+', first) else None
    if host == 'xiaohongshu.com':
        return f'xiaohongshu.com/user/profile/{third}' if first == 'user' and second == 'profile' and third else None
    if host == 'linkedin.com':
        return f'linkedin.com/{first}/{second}' if first in ('in', 'company') and second else None
    if host == 'medium.com':
        if first.startswith('@') and len(first) > 1:
            return f'medium.com/{first}'
        return _single_segment_key('medium.com', first, {'p', 'm', 'me', 'tag', 'search', 'topics', 'about'})
    if host == 'linktr.ee':
        return _single_segment_key('linktr.ee', first, {'s', 'discover', 'marketplace', 'blog', 'help'})
    if host == 'open.spotify.com':
        return f'open.spotify.com/{first}/{second}' if first in ('show', 'artist', 'user') and second else None
    if host == 'podcasts.apple.com':
        for seg in reversed(segments):
            if re.fullmatch(r'id[0-9]+', seg):
                return f'podcasts.apple.com/{seg}'
        return None
    if host == 'reddit.com':
        if first in ('u', 'user', 'r') and second:
            return f'reddit.com/{"u" if first == "user" else first}/{second}'
        return None
    return None


def normalize_domain(value):
    value = value.strip()
    if not value or re.search(r'[\s\x00-\x1f\x7f\\]', value):
        raise ToolError('Invalid domain/website: whitespace or backslash.')
    url = 'https:' + value if value.startswith('//') else value
    if '://' not in url:
        url = 'https://' + url
    try:
        p = urllib.parse.urlsplit(url)
        if p.scheme.lower() not in ('http', 'https') or p.username is not None or p.password is not None:
            raise ValueError()
        p.port  # Validate port before ignoring it for identity.
        host = (p.hostname or '').rstrip('.').encode('idna').decode('ascii').lower()
        host = host.removeprefix('www.')
        if len(host) > 253 or '.' not in host or any(not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', x) for x in host.split('.')):
            raise ValueError()
    except (ValueError, UnicodeError):
        raise ToolError('Invalid domain/website: use a public HTTP(S) hostname without credentials.') from None
    canonical = SOCIAL_HOST_ALIASES.get(host, host)
    if canonical in SOCIAL_CREATOR_HOSTS:
        creator_key = _extract_social_creator_key(canonical, p.path or '')
        if not creator_key or len(creator_key) > 255:
            raise ToolError(
                'Social platform URL must include a creator channel/profile path '
                '(e.g. youtube.com/@handle, instagram.com/username, tiktok.com/@handle).'
            )
        return creator_key
    return host


def semantic(scope, row):
    """Only expose known semantic fields; never leak raw cLark/snapshot attributes."""
    result = {public: row[raw] for public, raw in MAPS[scope].items() if raw in row}
    if 'email_addresses' in result:
        result['email_addresses'] = [
            {public: item[raw] for public, raw in {'email': 'emailAddress', 'primary': 'primary',
             'opted_out': 'optOut', 'invalid': 'invalid'}.items() if raw in item}
            for item in (result['email_addresses'] or []) if isinstance(item, dict)]
    return result


def encode(scope, values):
    result = {}
    for key, value in values.items():
        if value is not None and SPECS.get(scope, {}).get(key, {}).get('format') in ('date-time', 'date-or-date-time'):
            if key == 'published_on' and len(value) == 10:
                value += 'T00:00:00Z'
            value = parse_time(value).strftime('%Y-%m-%d %H:%M:%S')
        result[MAPS[scope][key]] = value
    return result


def object_schema(properties, required=()):
    return {'type': 'object', 'properties': properties, 'required': list(required), 'additionalProperties': False}


ID = {'type': 'string', 'minLength': 1, 'maxLength': 100, 'pattern': r'^[A-Za-z0-9_-]+$'}

def tool(name, description, properties, required=()):
    return {'name': name, 'description': description, 'inputSchema': object_schema(properties, required)}


TOOLS = [
    tool('list_projects', '列出全部 PR 项目：状态、目标市场/数量和规则摘要。', {}),
    tool('get_project_rulebook', '读取项目完整准入门槛、渠道、付费、留样、邮箱、SKU 和事实口径。', {'project_id': ID}, ['project_id']),
    tool('dedupe_media', '跨全库检查域名、别名、名称、集团/MCN、联系人禁联及项目重复；模糊命中需人工核实。',
         {'domain': {'type': 'string'}, 'website': {'type': 'string'}, 'name': {'type': 'string', 'minLength': 1},
          'emails': {'type': 'array', 'items': {'type': 'string', 'format': 'email'}}, 'project_id': ID}),
    tool('upsert_media_and_contact', '按规范域名幂等维护公共媒体；可选联系人按邮箱去重。并发新建需检查返回的重复提示。',
         {'media': object_schema(SPECS['Account'], ['name']), 'contact': object_schema(SPECS['Contact'], ['email'])}, ['media']),
    tool('add_media_to_project', '加入项目，保留后端唯一性和禁发校验；重复时后端会拒绝。',
         {'project_id': ID, 'media_id': ID, 'fields': object_schema(SPECS['CPrProjectMedia'])}, ['project_id', 'media_id']),
    tool('update_project_media', '更新执行/物流/付费/联盟/送审准备资料；提交甲方审核请用 submit_for_review，记录甲方审核结论请用 record_brand_decision。',
         {'project_media_id': ID, 'fields': object_schema(SPECS['CPrProjectMedia'])}, ['project_media_id', 'fields']),
    tool('submit_for_review', '批量将已备齐送审资料的项目媒体提交甲方审核（创建正式送审批次、置为审核中并同步至甲方门户）。',
         {'project_media_ids': {'type': 'array', 'items': ID}}, ['project_media_ids']),
    tool('record_brand_decision', '为项目媒体记录甲方审核结论（已通过/需补充资料/待定/未通过），同步创建或更新送审历史记录并按结论推进阶段（通过后即可推进至 06 确认合作/寄样/上线）。',
         {'project_media_id': ID,
          'decision': {'type': 'string', 'enum': ['已通过', '需补充资料', '待定', '未通过', 'approved', 'needs_info', 'pending', 'rejected']},
          'reason': {'type': 'string', 'maxLength': 2000},
          'decided_by': {'type': 'string', 'maxLength': 80}}, ['project_media_id', 'decision']),
    tool('list_project_media', '按项目、阶段、甲方审核结论、送审准备度或关键词筛选项目媒体，返回审核与媒体核心指标。',
         {'project_id': ID,
          'current_stage': SPECS['CPrProjectMedia']['current_stage'],
          'stages': {'type': 'array', 'items': SPECS['CPrProjectMedia']['current_stage']},
          'brand_decision': {'type': 'string', 'enum': ['待审核', '已通过', '需补充资料', '待定', '未通过']},
          'review_status': {'type': 'string', 'enum': ['未提交', '审核中', '已通过', '需补充资料', '已拒绝']},
          'cooperation_mode': EXTENSION_SPECS['CPrProjectMedia']['cooperation_mode'],
          'ready_for_review': {'type': 'boolean'},
          'search': {'type': 'string', 'maxLength': 200},
          'limit': {'type': 'integer', 'minimum': 1, 'maximum': 200}}),
    tool('list_data_gaps', '列出资料缺口非空的项目媒体，并附官网、阶段和下一步。', {'project_id': ID}),
    tool('list_due_followups', '列出到期/超期跟进以及所有未读回复，未读优先。截止时间使用 UTC。',
         {'project_id': ID, 'due_before': {'type': 'string', 'format': 'date-time'}}),
    tool('record_coverage', '为已上线项目媒体登记成果，自动从项目媒体关联项目和媒体。',
         {'project_media_id': ID, 'coverage': object_schema(SPECS['CPrCoverage'], ['name', 'coverage_url', 'published_on'])}, ['project_media_id', 'coverage']),
    tool('post_stream_note', '向项目、项目媒体或公共媒体动态流添加带来源的审计备注。',
         {'entity_type': {'type': 'string', 'enum': ['CPrProject', 'CPrProjectMedia', 'Account']},
          'entity_id': ID, 'text': {'type': 'string', 'minLength': 1, 'maxLength': 20000},
          'source': {'type': 'string', 'minLength': 1, 'maxLength': 1000}}, ['entity_type', 'entity_id', 'text', 'source']),
]
TOOL_INDEX = {t['name']: t for t in TOOLS}


def validate(value, schema, path='arguments'):
    kind = schema.get('type')
    kinds = kind if isinstance(kind, list) else [kind]
    ok = any((k == 'null' and value is None) or (k == 'object' and isinstance(value, dict)) or
             (k == 'array' and isinstance(value, list)) or (k == 'string' and isinstance(value, str)) or
             (k == 'boolean' and isinstance(value, bool)) or
             (k == 'integer' and type(value) is int) or
             (k == 'number' and type(value) in (int, float) and math.isfinite(value)) for k in kinds)
    if not ok:
        raise ToolError(f'{path}: expected {kind}.')
    if value is None:
        return
    if 'enum' in schema and value not in schema['enum']:
        raise ToolError(f'{path}: allowed values: {schema["enum"]}.')
    if isinstance(value, dict):
        for k in schema.get('required', []):
            if k not in value:
                raise ToolError(f'{path}.{k}: required.')
        for k, v in value.items():
            if k not in schema['properties']:
                raise ToolError(f'{path}.{k}: unknown or read-only field; use tools/list semantic names.')
            validate(v, schema['properties'][k], path + '.' + k)
    elif isinstance(value, list):
        for i, v in enumerate(value):
            validate(v, schema['items'], f'{path}[{i}]')
    elif isinstance(value, str):
        if len(value) < schema.get('minLength', 0) or len(value) > schema.get('maxLength', 1000000):
            raise ToolError(f'{path}: invalid length.')
        if 'pattern' in schema and not re.fullmatch(schema['pattern'], value):
            raise ToolError(f'{path}: invalid identifier.')
        fmt = schema.get('format')
        try:
            if fmt == 'email' and not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', value):
                raise ValueError()
            if fmt == 'uri':
                p = urllib.parse.urlsplit(value)
                if p.scheme not in ('http', 'https') or not p.hostname or p.username or p.password:
                    raise ValueError()
            if fmt == 'date':
                dt.date.fromisoformat(value)
            if fmt == 'date-time':
                parse_time(value)
            if fmt == 'date-or-date-time':
                dt.date.fromisoformat(value) if len(value) == 10 else parse_time(value)
        except (ValueError, ToolError):
            raise ToolError(f'{path}: invalid {fmt}; datetimes use ISO 8601 or UTC YYYY-MM-DD HH:MM:SS.') from None
    elif type(value) in (int, float) and (value < schema.get('minimum', -math.inf) or value > schema.get('maximum', math.inf)):
        raise ToolError(f'{path}: out of allowed range.')


def parse_time(value):
    stamp = dt.datetime.fromisoformat(value.replace('Z', '+00:00'))
    if len(value) <= 10:
        raise ValueError('time required')
    return (stamp if stamp.tzinfo else stamp.replace(tzinfo=dt.timezone.utc)).astimezone(dt.timezone.utc)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # Never forward an API key to another host.


class API:
    def __init__(self, url=None, key=None):
        self.url = (url or os.environ.get('ESPOCRM_URL', 'http://127.0.0.1:8090')).rstrip('/')
        p = urllib.parse.urlsplit(self.url)
        if p.scheme not in ('http', 'https') or not p.hostname or p.username or p.password or p.query or p.fragment:
            raise ToolError('ESPOCRM_URL must be an HTTP(S) installation URL without credentials/query.')
        self.key = key if key is not None else os.environ.get('ESPOCRM_API_KEY', '')
        self.opener = urllib.request.build_opener(NoRedirect)

    def request(self, method, path, body=None, query=None):
        if not self.key:
            raise ToolError('Set ESPOCRM_API_KEY to the provisioned PR Agent API key.')
        url = self.url + '/api/v1/' + path
        if query:
            url += '?' + urllib.parse.urlencode(query)
        data = None if body is None else json.dumps(body, ensure_ascii=False, allow_nan=False).encode()
        req = urllib.request.Request(url, data=data, method=method,
              headers={'X-Api-Key': self.key, 'Content-Type': 'application/json', 'Accept': 'application/json'})
        try:
            with self.opener.open(req, timeout=30) as response:
                raw = response.read()
            result = json.loads(raw) if raw else {}
            if not isinstance(result, dict):
                raise ToolError('EspoCRM returned an unexpected JSON response; expected an object.')
            return result
        except urllib.error.HTTPError as e:
            # Espo exposes validation/gate messages in X-Status-Reason. Never echo arbitrary HTTP bodies.
            reason = e.headers.get('X-Status-Reason', '') if e.headers else ''
            reason = reason.replace(self.key, '[redacted]')[:500]
            hint = {401: 'Check API key and active API user.', 403: 'PR Agent ACL denied this action.',
                    400: 'Check fields, duplicate project media or outreach gate.',
                    404: 'Record not found or not visible.', 409: 'Duplicate or concurrent write; run dedupe_media.'}.get(e.code, 'Check EspoCRM server logs.')
            raise ToolError(f'EspoCRM HTTP {e.code}: {hint}' + (f' {reason}' if reason else '')) from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise ToolError('Cannot reach EspoCRM. Check ESPOCRM_URL and network/timeout.') from None
        except (ValueError, UnicodeError):
            raise ToolError('EspoCRM returned invalid JSON.') from None

    def all(self, scope, query=None):
        rows, offset, seen = [], 0, set()
        while True:
            result = self.request('GET', scope, query={**(query or {}), 'maxSize': 200, 'offset': offset, 'orderBy': 'id', 'order': 'asc'})
            batch = result.get('list') if isinstance(result, dict) else None
            if not isinstance(batch, list):
                raise ToolError(f'EspoCRM {scope}: expected a list response.')
            if not batch:
                break
            for row in batch:
                if not isinstance(row, dict) or not row.get('id') or row['id'] in seen:
                    raise ToolError(f'EspoCRM {scope}: invalid/repeated pagination; retry after concurrent changes.')
                seen.add(row['id'])
                rows.append(row)
            offset += len(batch)
            total = result.get('total')
            if isinstance(total, int) and total >= 0 and offset >= total:
                break
        return rows

    def find(self, scope, attribute, value):
        return self.all(scope, {'where[0][type]': 'equals',
                              'where[0][attribute]': attribute, 'where[0][value]': value})

    def get(self, scope, identity):
        row = self.request('GET', scope + '/' + urllib.parse.quote(identity, safe=''))
        if not isinstance(row, dict) or not row.get('id'):
            raise ToolError(f'EspoCRM {scope}: invalid record response.')
        return row


def emails_of(row):
    return {str(x).strip().lower() for x in [row.get('emailAddress', ''),
        *(e.get('emailAddress', '') for e in (row.get('emailAddressData') or []) if isinstance(e, dict))] if x}


class Server:
    def __init__(self, api=None):
        self.api = api or API()

    def call(self, name, args):
        if name not in TOOL_INDEX:
            raise ToolError(f'Unknown tool: {name}. Use tools/list.')
        validate(args, TOOL_INDEX[name]['inputSchema'])
        return getattr(self, name)(**args)

    def list_projects(self):
        return [semantic('CPrProject', r) for r in self.api.all('CPrProject')]

    def get_project_rulebook(self, project_id):
        return semantic('CPrProject', self.api.get('CPrProject', project_id))

    def contacts(self, rows):
        # Hydrate only selected contacts; Espo's emailAddress filter already matches
        # primary and secondary addresses even when collections omit emailAddressData.
        return [row if 'emailAddressData' in row else {**row, **self.api.get('Contact', row['id'])}
                for row in rows]

    def dedupe_media(self, domain=None, website=None, name=None, emails=None, project_id=None):
        if not any([domain, website, name, emails]):
            raise ToolError('Provide domain/website, name or at least one email.')
        norm = normalize_domain(domain or website) if domain or website else None
        if domain and website and normalize_domain(website) != norm:
            raise ToolError('domain and website identify different hosts.')
        accounts = self.api.all('Account')
        wanted = {e.lower().strip() for e in emails or []}
        email_matches = {r['id']: r for email in sorted(wanted)
                         for r in self.api.find('Contact', 'emailAddress', email)}
        matched_contacts = self.contacts(email_matches.values())
        linked = {r.get('accountId') for r in matched_contacts}
        linked.update(i for r in matched_contacts for i in (r.get('accountsIds') or []))
        matches = []
        for r in accounts:
            reasons = []
            if norm and r.get('cNormalizedDomain') == norm:
                reasons.append('exact_domain')
            if norm and norm in (r.get('cAliasDomains') or '').lower():
                reasons.append('alias_fuzzy')
            if name and (name.casefold() in r.get('name', '').casefold() or
                         difflib.SequenceMatcher(None, name.casefold(), r.get('name', '').casefold()).ratio() >= .75):
                reasons.append('name_fuzzy')
            if r['id'] in linked:
                reasons.append('contact_account')
            if reasons:
                matches.append((r, reasons))
        by_id = {r['id']: r for r in accounts}
        groups, risks, visited = {}, [], set()
        def risk(row, layer):
            for key, blocked in [('cMediaStatus', '停刊'), ('cOutreachPolicy', '明确拒收主动PR')]:
                if row.get(key) == blocked:
                    risks.append({'layer': layer, 'id': row['id'], 'reason': blocked})
        for r, _ in matches:
            risk(r, 'media')
            parent = r.get('parentId')
            chain = {r['id']}
            while parent and parent not in chain:
                chain.add(parent)
                group = by_id.get(parent) or self.api.get('Account', parent)
                groups[parent] = group
                if parent not in visited:
                    risk(group, 'group')
                    visited.add(parent)
                parent = group.get('parentId')
        media_ids = {r['id'] for r, _ in matches} | set(groups)
        related = {}
        for media_id in sorted(media_ids):
            path = 'Account/' + urllib.parse.quote(media_id, safe='') + '/contacts'
            for r in self.api.all(path):
                if r['id'] not in email_matches:
                    related.setdefault(r['id'], r)
        relevant_contacts = matched_contacts + self.contacts(related.values())
        for r in relevant_contacts:
            if r.get('cDoNotContact') or r.get('cContactReachability') in ('退订拒联', '退信硬失败', '入口无效'):
                risks.append({'layer': 'contact', 'id': r['id'], 'reason': 'do_not_contact' if r.get('cDoNotContact') else r['cContactReachability']})
        existing = []
        if project_id:
            existing = [semantic('CPrProjectMedia', r) for r in self.api.all('CPrProjectMedia')
                        if r.get('prProjectId') == project_id and r.get('mediaId') in media_ids]
        return {'normalized_domain': norm, 'matches': [{'media': semantic('Account', r), 'reasons': why} for r, why in matches],
                'groups': [semantic('Account', r) for r in groups.values()],
                'contacts': [semantic('Contact', r) for r in relevant_contacts],
                'risks': risks, 'outreach_blocked': bool(risks), 'existing_project_media': existing}

    def upsert_media_and_contact(self, media, contact=None):
        if not media.get('normalized_domain') and not media.get('website'):
            raise ToolError('media.website or media.normalized_domain is required for idempotent upsert.')
        norm = normalize_domain(media.get('normalized_domain') or media['website'])
        if media.get('website') and normalize_domain(media['website']) != norm:
            raise ToolError('media.website and normalized_domain identify different hosts.')
        matches = self.api.find('Account', 'cNormalizedDomain', norm)
        if len(matches) > 1:
            raise ToolError('Multiple media share this normalized domain; resolve duplicates before updating.')
        contact_matches = []
        if contact:
            contact_matches = self.contacts(self.api.find('Contact', 'emailAddress', contact['email'].strip().lower()))
            if len(contact_matches) > 1:
                raise ToolError('Multiple contacts share this email; resolve duplicates before updating.')
            if contact_matches and contact_matches[0].get('accountId') and (not matches or contact_matches[0]['accountId'] != matches[0]['id']):
                raise ToolError('Contact email belongs to another media; review relationship before updating.')
        body = encode('Account', {**media, 'normalized_domain': norm})
        row = self.api.request('PUT' if matches else 'POST', 'Account' + ('/' + matches[0]['id'] if matches else ''), body)
        result = {'media': semantic('Account', row)}
        if contact:
            if not row.get('id'):
                raise ToolError('Media write returned no ID; contact not written.')
            body = encode('Contact', {**contact, 'email': contact['email'].strip().lower()})
            body.update(accountId=row['id'])
            if not contact_matches and not body.get('lastName'):
                body['lastName'] = body['emailAddress']
            try:
                saved = self.api.request('PUT' if contact_matches else 'POST', 'Contact' + ('/' + contact_matches[0]['id'] if contact_matches else ''), body)
            except ToolError as e:
                raise ToolError(f'Media {row["id"]} saved, contact failed; retry is idempotent. {e}') from None
            result['contact'] = semantic('Contact', saved)
        return result

    def add_media_to_project(self, project_id, media_id, fields=None):
        body = encode('CPrProjectMedia', fields or {})
        body.update(prProjectId=project_id, mediaId=media_id)
        body.setdefault('name', project_id + ' / ' + media_id)
        return semantic('CPrProjectMedia', self.api.request('POST', 'CPrProjectMedia', body))

    def update_project_media(self, project_media_id, fields):
        if not fields:
            raise ToolError('fields must contain at least one writable semantic field.')
        return semantic('CPrProjectMedia', self.api.request('PUT', 'CPrProjectMedia/' + project_media_id, encode('CPrProjectMedia', fields)))

    def submit_for_review(self, project_media_ids):
        if not project_media_ids or len(project_media_ids) > 200:
            raise ToolError('project_media_ids must contain between 1 and 200 record IDs.')
        return self.api.request('POST', 'PrReview/media/batch', {
            'action': 'batchSubmit',
            'ids': project_media_ids,
        })

    def record_brand_decision(self, project_media_id, decision, reason='', decided_by=''):
        decision_map = {
            '已通过': 'approved', 'approved': 'approved',
            '需补充资料': 'needs_info', 'needs_info': 'needs_info',
            '待定': 'pending', 'pending': 'pending',
            '未通过': 'rejected', 'rejected': 'rejected',
        }
        canonical = decision_map.get(decision)
        if not canonical:
            raise ToolError('decision must be one of: 已通过, 需补充资料, 待定, 未通过.')
        submission = self.api.request(
            'POST',
            'PrReview/media/' + urllib.parse.quote(project_media_id, safe=''),
            {
                'action': 'decide',
                'decision': canonical,
                'reason': (reason or '').strip(),
                'actorName': (decided_by or 'PR Agent').strip(),
            },
        )
        updated = semantic('CPrProjectMedia', self.api.get('CPrProjectMedia', project_media_id))
        return {'submission': submission, 'project_media': updated}

    def project_rows(self, project_id):
        return [r for r in self.api.all('CPrProjectMedia') if not project_id or r.get('prProjectId') == project_id]

    def enrich(self, rows):
        unique_ids = {row.get('mediaId') for row in rows if row.get('mediaId')}
        media = {}
        if len(unique_ids) > 10:
            # Avoid N+1 Account GET storms on large projects (1,000+ project media).
            for acc in self.api.all('Account'):
                acc_id = acc.get('id')
                if acc_id in unique_ids:
                    media[acc_id] = acc
        result = []
        for row in rows:
            identity = row.get('mediaId')
            if identity and identity not in media:
                media[identity] = self.api.get('Account', identity)
            acc = media.get(identity, {})
            result.append({
                **semantic('CPrProjectMedia', row),
                'media_website': acc.get('website'),
                'media_normalized_domain': acc.get('cNormalizedDomain'),
                'media_primary_platform': acc.get('cPrimaryPlatform'),
                'media_follower_count': acc.get('cFollowerCount'),
                'media_avg_views': acc.get('cAvgViews'),
                'media_monthly_visits': acc.get('cMonthlyVisits'),
                'media_tier': acc.get('cMediaTier'),
                'media_scope_type': acc.get('cMediaScopeType'),
                'media_vertical_categories': acc.get('cVerticalCategories'),
                'media_bio': acc.get('cMediaBio'),
            })
        return result

    def list_project_media(self, project_id=None, current_stage=None, stages=None, brand_decision=None,
                           review_status=None, cooperation_mode=None, ready_for_review=None,
                           search=None, limit=50):
        rows = self.project_rows(project_id)
        allowed_stages = set(stages or [])
        if current_stage:
            allowed_stages.add(current_stage)
        filtered = []
        advanced = {'05 合作条件确认', '06 已确认合作', '07 寄样运输中', '08 测评与待发布', '09 已上线', '10 暂缓／结束'}
        for row in rows:
            if allowed_stages and row.get('cCurrentStage') not in allowed_stages:
                continue
            if brand_decision and row.get('cBrandDecision') != brand_decision:
                continue
            if review_status and row.get('cReviewStatus') != review_status:
                continue
            if cooperation_mode and row.get('cCooperationMode') != cooperation_mode:
                continue
            if ready_for_review is not None:
                has_pack = bool((row.get('cReviewMaterialsUrl') or '').strip()
                                and (row.get('cReviewFormat') or '').strip()
                                and (row.get('cReviewBrief') or '').strip())
                can_submit = (row.get('cCurrentStage') not in advanced
                              and row.get('cReviewStatus') not in ('审核中', '已通过')
                              and row.get('cBrandDecision') not in ('待审核', '已通过'))
                if (has_pack and can_submit) != ready_for_review:
                    continue
            filtered.append(row)
        has_search = bool(search and search.strip())
        if not has_search:
            filtered.sort(key=lambda item: (item.get('modifiedAt') or item.get('createdAt') or ''), reverse=True)
            total = len(filtered)
            sliced = self.enrich(filtered[:limit])
            return {'total': total, 'returned': len(sliced), 'items': sliced}
        enriched = self.enrich(filtered)
        terms = search.strip().casefold().split()
        def matches(item):
            blob = ' '.join(str(item.get(k) or '') for k in (
                'name', 'media_name', 'media_website', 'media_normalized_domain',
                'review_format', 'review_brief', 'review_revision_note',
                'review_decision_reason', 'next_action',
            )).casefold()
            return all(term in blob for term in terms)
        enriched = [item for item in enriched if matches(item)]
        enriched.sort(key=lambda item: (item.get('modified_at') or item.get('created_at') or ''), reverse=True)
        sliced = enriched[:limit]
        return {'total': len(enriched), 'returned': len(sliced), 'items': sliced}

    def list_data_gaps(self, project_id=None):
        return self.enrich([r for r in self.project_rows(project_id) if r.get('cDataGaps')])

    def list_due_followups(self, project_id=None, due_before=None):
        cutoff = parse_time(due_before) if due_before else dt.datetime.now(dt.timezone.utc)
        rows = []
        for row in self.project_rows(project_id):
            due = row.get('cNextFollowUp')
            try:
                is_due = bool(due) and parse_time(due) <= cutoff
            except ValueError:
                raise ToolError(f'Invalid next_follow_up on project media {row["id"]}.') from None
            if row.get('cHasUnreadReply') or is_due:
                rows.append(row)
        rows.sort(key=lambda r: (not r.get('cHasUnreadReply', False), r.get('cNextFollowUp') or '9999'))
        return self.enrich(rows)

    def record_coverage(self, project_media_id, coverage):
        pm = self.api.get('CPrProjectMedia', project_media_id)
        if pm.get('cCurrentStage') != '09 已上线' and pm.get('cPublicationStatus') != '已发布':
            raise ToolError('Coverage requires an already published collaboration (current_stage=09 已上线 or publication_status=已发布).')
        if not pm.get('prProjectId') or not pm.get('mediaId'):
            raise ToolError('Project media is missing its project/media relation.')
        body = encode('CPrCoverage', coverage)
        body.update(prProjectId=pm['prProjectId'], mediaId=pm['mediaId'], projectMediaId=project_media_id)
        return semantic('CPrCoverage', self.api.request('POST', 'CPrCoverage', body))

    def post_stream_note(self, entity_type, entity_id, text, source):
        return semantic('Note', self.api.request('POST', 'Note', dict(type='Post', parentType=entity_type,
            parentId=entity_id, post=f'{text}\n\n[PR Agent | source: {source}]')))

    def dispatch(self, request):
        if not isinstance(request, dict) or request.get('jsonrpc') != '2.0' or not isinstance(request.get('method'), str):
            return rpc_error(None, -32600, 'Invalid JSON-RPC 2.0 request.')
        identity = request.get('id')
        if 'id' in request and (isinstance(identity, (list, dict, bool)) or not isinstance(identity, (str, int, type(None)))):
            return rpc_error(None, -32600, 'Invalid request id.')
        if 'id' not in request:
            return None
        method, params = request['method'], request.get('params', {})
        if not isinstance(params, dict):
            return rpc_error(identity, -32602, 'params must be an object.')
        if method == 'initialize':
            version = params.get('protocolVersion')
            result = {'protocolVersion': version if version in ('2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25') else '2024-11-05',
                      'capabilities': {'tools': {'listChanged': False}},
                      'serverInfo': {'name': 'pr-agent', 'version': '1.2.0'},
                      'instructions': (
                          '215lab PR CRM (pr-agent) MCP server. Proactively invoke these tools whenever the user asks about '
                          'PR CRM, PR projects, influencers/creators/media onboarding or deduplication (查重/入库/风控), '
                          'follow-ups/unread replies (待跟进/未读/日报), client review submission or decisions (备料送审/提交审核/甲方审核/通过/需补充资料), '
                          'sample shipping (寄样/SKU), or published coverage (上线成果). Follow these core rules: '
                          '(1) Always run dedupe_media before creating/updating media; STOP and report if outreach_blocked=true. '
                          '(2) For social creators (YouTube/TikTok/Instagram/X/Bilibili/Xiaohongshu), use channel/profile homepage URLs only—never bare platform domains or single video URLs. '
                          '(3) Before submitting for review, populate review_materials_url, review_format, review_brief (plus cooperation_mode, quoted_fee, fee_currency, deliverables for paid/hybrid deals), then call submit_for_review. '
                          '(4) To record confirmed brand approval/feedback (e.g., from client sheet/email/Feishu), call record_brand_decision with a clear reason/source; after approval, you may advance to 06 已确认合作/shipping/coverage. '
                          '(5) When revising a 需补充资料 record, include review_revision_note explaining the changes.'
                      )}
        elif method == 'ping':
            result = {}
        elif method == 'tools/list':
            result = {'tools': TOOLS}
        elif method == 'tools/call':
            if not isinstance(params.get('name'), str) or not isinstance(params.get('arguments', {}), dict):
                return rpc_error(identity, -32602, 'tools/call requires name:string and arguments:object.')
            if params['name'] not in TOOL_INDEX:
                return rpc_error(identity, -32602, 'Unknown tool. Use tools/list.')
            try:
                value = self.call(params['name'], params.get('arguments', {}))
                result = {'content': [{'type': 'text', 'text': json.dumps(value, ensure_ascii=False, allow_nan=False)}], 'isError': False}
            except ToolError as e:
                result = {'content': [{'type': 'text', 'text': str(e)}], 'isError': True}
            except Exception:
                print('PR Agent: unexpected tool failure; inspect server/API compatibility.', file=sys.stderr)
                result = {'content': [{'type': 'text', 'text': 'Unexpected server error. Check EspoCRM response format and server logs.'}], 'isError': True}
        else:
            return rpc_error(identity, -32601, 'Method not found.')
        return {'jsonrpc': '2.0', 'id': identity, 'result': result}


def rpc_error(identity, code, message):
    return {'jsonrpc': '2.0', 'id': identity, 'error': {'code': code, 'message': message}}


MAX_MESSAGE = 8 * 1024 * 1024


def read_message(stream):
    line = stream.readline(MAX_MESSAGE + 1)
    while line in (b'\n', b'\r\n'):
        line = stream.readline(MAX_MESSAGE + 1)
    if not line:
        return None
    if len(line) > MAX_MESSAGE:
        raise ToolError('Message exceeds 8 MiB.')
    framed = not line.lstrip().startswith((b'{', b'[')) and b':' in line and not line.lstrip().startswith(b'"')
    if framed:
        headers, count = {}, 0
        while line not in (b'\r\n', b'\n'):
            if not line or count > 32:
                raise ToolError('Invalid or truncated Content-Length headers.')
            try:
                key, value = line.decode('ascii').split(':', 1)
            except (ValueError, UnicodeError):
                raise ToolError('Invalid frame header.') from None
            key = key.strip().lower()
            if key in headers:
                raise ToolError('Duplicate frame header.')
            headers[key] = value.strip()
            line = stream.readline(8193)
            if len(line) > 8192:
                raise ToolError('Frame header too large.')
            count += 1
        try:
            length = int(headers['content-length'])
        except (KeyError, ValueError):
            raise ToolError('Missing/invalid Content-Length.') from None
        if not 0 < length <= MAX_MESSAGE:
            raise ToolError('Content-Length must be between 1 and 8 MiB.')
        chunks, remaining = [], length
        while remaining:
            chunk = stream.read(remaining)
            if not chunk:
                raise ToolError('Truncated Content-Length body.')
            chunks.append(chunk)
            remaining -= len(chunk)
        line = b''.join(chunks)
    return framed, line


def serve(instream=None, outstream=None, server=None):
    instream = instream or sys.stdin.buffer
    outstream = outstream or sys.stdout.buffer
    server = server or Server()
    while True:
        try:
            message = read_message(instream)
        except ToolError as e:
            print(f'PR Agent transport error: {e}', file=sys.stderr)
            return 1  # A damaged frame cannot be safely resynchronized.
        if message is None:
            return 0
        framed, payload = message
        try:
            request = json.loads(payload, parse_constant=lambda x: (_ for _ in ()).throw(ValueError(x)))
            response = server.dispatch(request)
        except (ValueError, UnicodeError):
            response = rpc_error(None, -32700, 'Parse error: invalid JSON.')
        if response is not None:
            data = json.dumps(response, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode()
            outstream.write((f'Content-Length: {len(data)}\r\n\r\n'.encode() + data) if framed else data + b'\n')
            outstream.flush()


if __name__ == '__main__':
    try:
        sys.exit(serve())
    except ToolError as error:
        print(f'PR Agent configuration error: {error}', file=sys.stderr)
        sys.exit(1)
