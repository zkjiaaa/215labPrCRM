<?php

declare(strict_types=1);

use Espo\Core\Application;
use Espo\Core\ApplicationUser;
use Espo\ORM\EntityManager;

// Run from any directory inside the official EspoCRM container.
chdir('/var/www/html');
require '/var/www/html/bootstrap.php';

$templates = [
    [
        'name' => '[PR] DE Editorial Pitch — 独立测评首次邀约 (德语)',
        'subject' => 'Unabhängiger Produkttest für {Account.name}: [Produkt / relevante Kategorie]',
        'body' => <<<'BODY'
Hallo {Contact.name},

ich melde mich im Namen von [Marke]. Ihr Beitrag zu [konkreter Artikel / Thema mit Link] hat uns angesprochen, besonders [ehrliche, konkrete Beobachtung]. Deshalb könnte [Produkt] für die Leserinnen und Leser von {Account.name} interessant sein.

Das Produkt richtet sich an [Zielgruppe] und soll [konkretes Problem] lösen. Der relevante Ansatz: [belegbare Besonderheit, ohne Superlative]. Technische Daten und Bildmaterial finden Sie hier: [Pressemappe / Produktlink].

Wir möchten Ihnen einen unabhängigen redaktionellen Test anbieten. Es gibt keine Verpflichtung zur Veröffentlichung, zu einer positiven Bewertung oder zu einer Freigabe durch die Marke. Testumfang, Urteil und Zeitpunkt liegen bei Ihrer Redaktion. Eine etwaige Kennzeichnung erfolgt nach Ihren redaktionellen Regeln.

Bei Interesse klären wir vor dem Versand Verfügbarkeit, Lieferland und ob das Testgerät zurückgegeben werden muss oder verbleiben darf. Bitte senden Sie noch keine private Lieferadresse, solange wir die Rahmenbedingungen nicht gemeinsam bestätigt haben.

Passt das grundsätzlich zu Ihrer aktuellen Planung? Gern schicke ich Ihnen zunächst weitere Informationen. Falls eine andere Person zuständig ist oder Sie keine weiteren PR-Anfragen wünschen, geben Sie mir bitte kurz Bescheid.

Viele Grüße
[Name]
[Position / Agentur im Auftrag von Marke]
[Kontakt / Website]
BODY,
    ],
    [
        'name' => '[PR] IT Editorial Pitch — 独立测评首次邀约 (意大利语)',
        'subject' => 'Proposta di prova editoriale indipendente per {Account.name}: [prodotto]',
        'body' => <<<'BODY'
Buongiorno {Contact.name},

sono [nome] e seguo le relazioni stampa di [marchio]. Ho letto il vostro articolo [titolo e link]: [osservazione specifica e pertinente]. Credo che [prodotto] possa offrire uno spunto utile al pubblico di {Account.name}, in particolare a chi [esigenza concreta].

Il prodotto è pensato per [destinatari] e propone [caratteristica verificabile / caso d’uso]. Qui trovate scheda tecnica, immagini e informazioni di contesto: [link alla cartella stampa].

Vorremmo proporvi una prova editoriale indipendente. Non chiediamo garanzie di pubblicazione, giudizi positivi o approvazione preventiva del contenuto. Modalità della prova, valutazione e calendario rimangono interamente a vostra discrezione; eventuali indicazioni sulla fornitura del campione seguiranno le vostre regole editoriali.

Se la proposta vi interessa, possiamo concordare prima dell’invio disponibilità del campione, paese di consegna e condizioni di eventuale restituzione o mantenimento. Non è necessario condividere un indirizzo privato in questa fase.

È un tema in linea con il vostro piano editoriale? Posso inviarvi maggiori dettagli oppure rivolgermi al collega più adatto. Se preferite non ricevere altre proposte PR, vi prego di farmelo sapere.

Grazie per l’attenzione,
[Nome]
[Ruolo / agenzia per conto del marchio]
[Contatti / sito]
BODY,
    ],
    [
        'name' => '[PR] Media Kit & Audience Request — 意向后索取媒体包 (英语)',
        'subject' => 'Next steps for {Account.name} — media kit and audience context',
        'body' => <<<'BODY'
Hi {Contact.name},

Thank you for your interest in [product / project]. To help our team assess the fit and propose sensible next steps, could you share your current media kit for {Account.name}, or a brief summary covering the points below?

• Your main audience markets, languages and relevant interests.
• Recent monthly reach or readership, with the measurement source and reporting period. For websites, please distinguish unique visitors from visits; for creators, typical views and engagement on comparable content are helpful.
• The channels and formats you would consider, with two or three relevant editorial or review examples.
• Whether you are considering independent editorial coverage, a paid placement, affiliate activity, or a combination. If fees apply, please separate the scope, deliverables, usage rights and pricing.
• Any sample requirements and an indicative review or publication window, if known.

Aggregated figures or an existing deck are sufficient; we do not need personal audience data or access to your analytics account. Please flag estimates so we can interpret them correctly.

This request is for internal evaluation and does not confirm a booking, payment, sample shipment or publication commitment. We will confirm any agreed scope and sample terms in writing before proceeding. Independent editorial decisions remain yours.

Thanks again,
[Name]
[Role / agency representing brand]
[Contact details]
BODY,
    ],
    [
        'name' => '[PR] Paid-to-Free Counter Invite — 报价后邀约免费独立测评 (英语)',
        'subject' => 'Re: {Account.name} — would an independent editorial review be of interest?',
        'body' => <<<'BODY'
Hi {Contact.name},

Thank you for sharing your proposal and rates for [project / product]. We appreciate the work involved in producing thoughtful coverage for {Account.name}.

For this round, we are exploring independent editorial reviews without a placement fee. Would you be open to considering [product] on that basis, if it fits your audience and editorial calendar?

We can discuss providing a review unit and relevant product information, subject to availability and written confirmation of shipping and sample terms. There would be no required deliverables, guaranteed publication, positive verdict, brand approval of your review, or obligation to include promotional links. Your assessment and any editorial coverage would remain fully independent. Please use the disclosures your policies require for a supplied review unit.

This is a separate editorial invitation, not acceptance of the paid proposal or a request to deliver the quoted sponsored package without compensation. If you only take paid partnerships for this category, we understand and can close this invitation for now.

If an independent test is of interest, please let me know your preferred format and any sample requirements. We can then confirm the practical details before arranging anything.

Best,
[Name]
[Role / agency representing brand]
[Contact details]
BODY,
    ],
    [
        'name' => '[PR] US Creator & Affiliate Outreach — 美国创作者/联盟合作邀约 (英语)',
        'subject' => '{Account.name} × [Brand] — independent review / affiliate conversation',
        'body' => <<<'BODY'
Hi {Contact.name},

I’m [name], working with [brand]. Your [specific video / article and link] stood out because [specific observation]. We think [product] may be relevant to your US audience, especially viewers who [real use case]. Product details: [link].

Would you be interested in discussing either of these options?

• An independent hands-on review: we can explore a review unit, subject to availability and agreed sample terms. There is no obligation to publish or provide a positive assessment, and we do not require editorial approval.
• An affiliate relationship: if there is a fit, we can share the proposed platform, eligible products, commission, attribution window, payout conditions and any audience offer for your review. No rate, earnings or acceptance is promised by this invitation.

These can be considered separately. If you prefer a paid production arrangement, please send your media kit and a scope-based quote so we can evaluate it before making any commitment. Content licensing, paid amplification and exclusivity would require a separate written agreement.

Please clearly disclose any material connection, including a supplied product or affiliate commission, in the content and near relevant links as appropriate. Your honest opinion remains your own.

If interested, could you share your main audience markets, a relevant example and preferred collaboration route? We will agree the details before shipping a unit or activating a partnership. If this is not a fit, a quick reply is enough and we will respect it.

Best,
[Name]
[Role / agency representing brand]
[Contact / website]
BODY,
    ],
];

try {
    $application = new Application();
    $container = $application->getContainer();
    $container->getByClass(ApplicationUser::class)->setupSystemUser();
    $orm = $container->getByClass(EntityManager::class);
    $repository = $orm->getRDBRepository('EmailTemplate');
    foreach ($templates as $template) {
        if ($repository->where(['name' => $template['name'], 'deleted' => false])->findOne()) {
            echo 'EXISTS: ' . $template['name'] . PHP_EOL;
            continue;
        }
        $entity = $repository->getNew();
        $entity->set([
            'name' => $template['name'], 'subject' => $template['subject'],
            'body' => nl2br(htmlspecialchars($template['body'], ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8')),
            'isHtml' => true, 'status' => 'Active', 'oneOff' => false,
            'description' => '可复用 PR 模板；发送前替换所有方括号内容，核对 Account / Contact 合并值及事实。',
        ]);
        $orm->saveEntity($entity);
        echo 'CREATED: ' . $template['name'] . PHP_EOL;
    }
} catch (Throwable $e) {
    fwrite(STDERR, 'Template initialization failed (' . get_class($e) . '). Check EspoCRM logs.' . PHP_EOL);
    exit(1);
}
