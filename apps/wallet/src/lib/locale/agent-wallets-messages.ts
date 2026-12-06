import type { Locale } from './index';

const en = {
  title: 'Agent wallets',
  create: 'Create agent',
  claim: 'Claim agent',
  empty: 'No agent wallets',
  back: 'Back',
  refresh: 'Refresh',
  loading: 'Loading',
  failed: 'The request could not be completed.',
  unavailable: 'Sign in to your owner account to manage agent wallets.',
  connectionRequired: 'The owner session is not available. Reopen this screen after signing in.',
  label: 'Agent name',
  keyNotice:
    'The key file is downloaded once. Keep it private and back it up; this page keeps no copy.',
  created: 'Agent created. Your key file has been handed over.',
  createFailed: 'Creation stopped. Do not retry until you have checked your agent list.',
  ownerId: 'Owner user ID',
  claimCode: 'Claim code',
  claimHelp:
    'Ask the agent to sign a claim for this owner ID. Paste or scan the JSON containing did, expires and signature.',
  scan: 'Scan code',
  stopScan: 'Stop scanning',
  cameraFailed: 'The camera could not read a claim code. Paste the code instead.',
  invalid: 'Check the entered values.',
  claimed: 'Agent claimed',
  balance: 'Balance',
  mode: 'Mode',
  read_only: 'Read only',
  trade_only: 'Trading only',
  full: 'Full access',
  paused: 'Paused',
  active: 'Active',
  fund: 'Fund',
  withdraw: 'Withdraw',
  revoke: 'Revoke',
  pause: 'Pause',
  resume: 'Resume',
  amount: 'Amount (base units)',
  token: 'Token address (empty for PAX)',
  destination: 'Destination',
  source: 'Source',
  confirm: 'Confirm transfer',
  cancel: 'Cancel',
  transferNotice: 'Review the exact amount, asset and full destination before confirming.',
  uncertain: 'The transfer outcome is unknown. Check activity before making another transfer.',
  policy: 'Limits and policy',
  save: 'Save policy',
  saved: 'Saved',
  txCap: 'Transaction cap (wei)',
  dailyCap: 'Daily cap (wei)',
  approveCap: 'Approval cap (base units)',
  rate: 'Requests per minute',
  reset: 'Daily reset hour (UTC)',
  native: 'Allow native transfers',
  allowlist: 'Only allowlisted withdrawals',
  budgets: 'Budgets',
  rules: 'Rules',
  addBudget: 'Add budget',
  addRule: 'Add rule',
  remove: 'Remove',
  cap: 'Cap (base units)',
  expires: 'Expires in seconds',
  contract: 'Contract',
  selector: 'Function selector',
  address: 'Address',
  withdrawal: 'Withdrawal',
  tokenSubject: 'Token',
  target: 'Target contract (optional)',
  effect: 'Effect',
  allow: 'Allow',
  deny: 'Deny',
  value: 'Rule value',
  note: 'Note',
  remaining: 'Remaining',
  spent: 'Spent',
  activity: 'Activity',
  noActivity: 'No activity',
  transaction: 'Transaction',
  message: 'Message signed',
  typed_data: 'Typed data signed',
  unknownActivity: 'Agent activity',
  prepareRevoke: 'Review revocation',
  revokeHelp:
    'Withdraw every balance to the owner, pause the agent, clear spending caps, and remove rules and budgets.',
  startRevoke: 'Start revocation',
  resumeRevoke: 'Resume revocation',
  complete: 'Complete',
  pending: 'Pending',
  sweep: 'Withdraw balance',
  freeze: 'Pause agent',
  removeRule: 'Remove rule',
  removeBudget: 'Remove budget',
  revokeFailed: 'Revocation stopped at the highlighted step. Completed steps will not be repeated.',
  reconcile: 'This withdrawal may have been submitted. Verify its transaction before resuming.',
  txHash: 'Confirmed withdrawal transaction hash',
  reconcileAction: 'Verify withdrawal',
  noBalance: 'Balance unavailable',
};
export type AgentWalletsMessages = { [K in keyof typeof en]: string };

// Each row follows the English catalogue's key order.
function catalog(values: string): AgentWalletsMessages {
  const entries = values.split('|');
  const keys = Object.keys(en) as (keyof AgentWalletsMessages)[];
  if (entries.length !== keys.length) throw new Error('Invalid agent wallet catalogue');
  return Object.fromEntries(
    keys.map((key, index) => [key, entries[index]])
  ) as AgentWalletsMessages;
}

export const AGENT_WALLETS_MESSAGES: Readonly<Record<Locale, AgentWalletsMessages>> = {
  en,
  es: catalog(
    'Monederos de agentes|Crear agente|Reclamar agente|No hay monederos de agentes|Atrás|Actualizar|Cargando|No se pudo completar la solicitud.|Inicia sesión con tu cuenta de propietario para gestionar agentes.|La sesión del propietario no está disponible. Abre esta pantalla tras iniciar sesión.|Nombre del agente|El archivo de clave se descarga una vez. Guárdalo en privado y haz una copia; esta página no conserva ninguna.|Agente creado. Se ha entregado el archivo de clave.|La creación se detuvo. Revisa la lista de agentes antes de reintentar.|ID del propietario|Código de reclamación|Pide al agente que firme para este ID. Pega o escanea el JSON con did, expires y signature.|Escanear código|Detener escaneo|No se pudo leer el código. Pégalo en su lugar.|Comprueba los valores.|Agente reclamado|Saldo|Modo|Solo lectura|Solo operaciones|Acceso completo|Pausado|Activo|Añadir fondos|Retirar|Revocar|Pausar|Reanudar|Importe (unidades base)|Dirección del token (vacía para PAX)|Destino|Origen|Confirmar transferencia|Cancelar|Revisa el importe exacto, el activo y la dirección completa antes de confirmar.|Resultado desconocido. Revisa la actividad antes de otra transferencia.|Límites y política|Guardar política|Guardado|Límite por transacción (wei)|Límite diario (wei)|Límite de aprobación (unidades base)|Solicitudes por minuto|Hora de reinicio diario (UTC)|Permitir transferencias nativas|Solo retiros autorizados|Presupuestos|Reglas|Añadir presupuesto|Añadir regla|Eliminar|Límite (unidades base)|Caduca en segundos|Contrato|Selector de función|Dirección|Retiro|Token|Contrato de destino (opcional)|Efecto|Permitir|Denegar|Valor de la regla|Nota|Restante|Gastado|Actividad|Sin actividad|Transacción|Mensaje firmado|Datos tipados firmados|Actividad del agente|Revisar revocación|Retira todos los saldos al propietario, pausa el agente, borra límites, reglas y presupuestos.|Iniciar revocación|Reanudar revocación|Completo|Pendiente|Retirar saldo|Pausar agente|Eliminar regla|Eliminar presupuesto|La revocación se detuvo en el paso marcado. Los pasos completados no se repiten.|Este retiro puede haberse enviado. Verifica su transacción antes de continuar.|Hash del retiro confirmado|Verificar retiro|Saldo no disponible'
  ),
  fr: catalog(
    'Portefeuilles des agents|Créer un agent|Revendiquer un agent|Aucun portefeuille d’agent|Retour|Actualiser|Chargement|La demande n’a pas pu aboutir.|Connectez-vous au compte propriétaire pour gérer les agents.|Session propriétaire indisponible. Rouvrez cet écran après connexion.|Nom de l’agent|Le fichier de clé est téléchargé une seule fois. Gardez-le privé et sauvegardez-le ; cette page ne le conserve pas.|Agent créé. Le fichier de clé a été remis.|Création interrompue. Vérifiez la liste des agents avant de réessayer.|Identifiant du propriétaire|Code de revendication|Demandez à l’agent de signer pour cet identifiant. Collez ou scannez le JSON contenant did, expires et signature.|Scanner le code|Arrêter le scan|Impossible de lire le code. Collez-le à la place.|Vérifiez les valeurs.|Agent revendiqué|Solde|Mode|Lecture seule|Transactions uniquement|Accès complet|En pause|Actif|Approvisionner|Retirer|Révoquer|Suspendre|Reprendre|Montant (unités de base)|Adresse du jeton (vide pour PAX)|Destination|Source|Confirmer le transfert|Annuler|Vérifiez le montant exact, l’actif et l’adresse complète avant de confirmer.|Résultat inconnu. Vérifiez l’activité avant un autre transfert.|Limites et politique|Enregistrer la politique|Enregistré|Plafond par transaction (wei)|Plafond journalier (wei)|Plafond d’approbation (unités de base)|Requêtes par minute|Heure de réinitialisation (UTC)|Autoriser les transferts natifs|Retraits autorisés uniquement|Budgets|Règles|Ajouter un budget|Ajouter une règle|Supprimer|Plafond (unités de base)|Expiration en secondes|Contrat|Sélecteur de fonction|Adresse|Retrait|Jeton|Contrat cible (facultatif)|Effet|Autoriser|Refuser|Valeur de la règle|Note|Restant|Dépensé|Activité|Aucune activité|Transaction|Message signé|Données typées signées|Activité de l’agent|Examiner la révocation|Retirer tous les soldes au propriétaire, suspendre l’agent et supprimer plafonds, règles et budgets.|Commencer la révocation|Reprendre la révocation|Terminé|En attente|Retirer le solde|Suspendre l’agent|Supprimer la règle|Supprimer le budget|Révocation interrompue à l’étape indiquée. Les étapes terminées ne seront pas répétées.|Ce retrait a peut-être été envoyé. Vérifiez sa transaction avant de reprendre.|Hash du retrait confirmé|Vérifier le retrait|Solde indisponible'
  ),
  de: catalog(
    'Agenten-Wallets|Agent erstellen|Agent übernehmen|Keine Agenten-Wallets|Zurück|Aktualisieren|Laden|Die Anfrage konnte nicht abgeschlossen werden.|Melden Sie sich mit Ihrem Eigentümerkonto an.|Eigentümersitzung nicht verfügbar. Öffnen Sie diese Seite nach der Anmeldung erneut.|Agentenname|Die Schlüsseldatei wird einmal heruntergeladen. Bewahren Sie sie privat auf und sichern Sie sie; diese Seite behält keine Kopie.|Agent erstellt. Die Schlüsseldatei wurde übergeben.|Erstellung angehalten. Prüfen Sie vor einem erneuten Versuch die Agentenliste.|Eigentümer-ID|Übernahmecode|Lassen Sie den Agenten für diese ID signieren. JSON mit did, expires und signature einfügen oder scannen.|Code scannen|Scan beenden|Code konnte nicht gelesen werden. Fügen Sie ihn ein.|Prüfen Sie die Werte.|Agent übernommen|Guthaben|Modus|Nur lesen|Nur Handel|Vollzugriff|Pausiert|Aktiv|Einzahlen|Abheben|Widerrufen|Pausieren|Fortsetzen|Betrag (Basiseinheiten)|Token-Adresse (leer für PAX)|Ziel|Quelle|Übertragung bestätigen|Abbrechen|Prüfen Sie den genauen Betrag, den Vermögenswert und die vollständige Zieladresse.|Ergebnis unbekannt. Prüfen Sie vor einer weiteren Übertragung die Aktivitäten.|Limits und Richtlinie|Richtlinie speichern|Gespeichert|Transaktionslimit (Wei)|Tageslimit (Wei)|Freigabelimit (Basiseinheiten)|Anfragen pro Minute|Tägliche Rücksetzstunde (UTC)|Native Übertragungen erlauben|Nur erlaubte Auszahlungen|Budgets|Regeln|Budget hinzufügen|Regel hinzufügen|Entfernen|Limit (Basiseinheiten)|Ablauf in Sekunden|Vertrag|Funktionsselektor|Adresse|Auszahlung|Token|Zielvertrag (optional)|Wirkung|Erlauben|Verweigern|Regelwert|Notiz|Verbleibend|Ausgegeben|Aktivitäten|Keine Aktivitäten|Transaktion|Nachricht signiert|Typisierte Daten signiert|Agentenaktivität|Widerruf prüfen|Alle Guthaben an den Eigentümer auszahlen, Agent pausieren und Limits, Regeln und Budgets entfernen.|Widerruf starten|Widerruf fortsetzen|Abgeschlossen|Ausstehend|Guthaben abheben|Agent pausieren|Regel entfernen|Budget entfernen|Widerruf am markierten Schritt angehalten. Fertige Schritte werden nicht wiederholt.|Diese Auszahlung wurde möglicherweise gesendet. Prüfen Sie die Transaktion vor dem Fortsetzen.|Hash der bestätigten Auszahlung|Auszahlung prüfen|Guthaben nicht verfügbar'
  ),
  pt: catalog(
    'Carteiras de agentes|Criar agente|Reivindicar agente|Nenhuma carteira de agente|Voltar|Atualizar|Carregando|Não foi possível concluir o pedido.|Entre na conta do proprietário para gerenciar agentes.|Sessão do proprietário indisponível. Reabra esta tela após entrar.|Nome do agente|O arquivo de chave é baixado uma vez. Mantenha-o privado e faça uma cópia; esta página não o guarda.|Agente criado. O arquivo de chave foi entregue.|Criação interrompida. Verifique a lista de agentes antes de tentar novamente.|ID do proprietário|Código de reivindicação|Peça ao agente para assinar para este ID. Cole ou leia o JSON com did, expires e signature.|Ler código|Parar leitura|Não foi possível ler o código. Cole-o.|Verifique os valores.|Agente reivindicado|Saldo|Modo|Somente leitura|Somente negociação|Acesso completo|Pausado|Ativo|Adicionar fundos|Retirar|Revogar|Pausar|Retomar|Valor (unidades base)|Endereço do token (vazio para PAX)|Destino|Origem|Confirmar transferência|Cancelar|Confira o valor exato, o ativo e o endereço completo antes de confirmar.|Resultado desconhecido. Verifique a atividade antes de outra transferência.|Limites e política|Salvar política|Salvo|Limite por transação (wei)|Limite diário (wei)|Limite de aprovação (unidades base)|Pedidos por minuto|Hora de reinício diário (UTC)|Permitir transferências nativas|Somente saques autorizados|Orçamentos|Regras|Adicionar orçamento|Adicionar regra|Remover|Limite (unidades base)|Expira em segundos|Contrato|Seletor de função|Endereço|Saque|Token|Contrato de destino (opcional)|Efeito|Permitir|Negar|Valor da regra|Nota|Restante|Gasto|Atividade|Sem atividade|Transação|Mensagem assinada|Dados tipados assinados|Atividade do agente|Revisar revogação|Retire todos os saldos para o proprietário, pause o agente e remova limites, regras e orçamentos.|Iniciar revogação|Retomar revogação|Concluído|Pendente|Retirar saldo|Pausar agente|Remover regra|Remover orçamento|Revogação interrompida na etapa marcada. Etapas concluídas não serão repetidas.|Este saque pode ter sido enviado. Verifique a transação antes de retomar.|Hash do saque confirmado|Verificar saque|Saldo indisponível'
  ),
  it: catalog(
    'Portafogli degli agenti|Crea agente|Rivendica agente|Nessun portafoglio agente|Indietro|Aggiorna|Caricamento|Impossibile completare la richiesta.|Accedi con il conto del proprietario per gestire gli agenti.|Sessione del proprietario non disponibile. Riapri questa schermata dopo l’accesso.|Nome agente|Il file della chiave viene scaricato una volta. Conservalo privatamente e creane una copia; la pagina non lo conserva.|Agente creato. Il file della chiave è stato consegnato.|Creazione interrotta. Controlla l’elenco degli agenti prima di riprovare.|ID del proprietario|Codice di rivendicazione|Chiedi all’agente di firmare per questo ID. Incolla o scansiona il JSON con did, expires e signature.|Scansiona codice|Ferma scansione|Impossibile leggere il codice. Incollalo.|Controlla i valori.|Agente rivendicato|Saldo|Modalità|Sola lettura|Solo scambi|Accesso completo|In pausa|Attivo|Finanzia|Preleva|Revoca|Pausa|Riprendi|Importo (unità base)|Indirizzo token (vuoto per PAX)|Destinazione|Origine|Conferma trasferimento|Annulla|Controlla importo esatto, risorsa e indirizzo completo prima di confermare.|Esito sconosciuto. Controlla l’attività prima di un altro trasferimento.|Limiti e politica|Salva politica|Salvato|Limite per transazione (wei)|Limite giornaliero (wei)|Limite approvazione (unità base)|Richieste al minuto|Ora di ripristino giornaliero (UTC)|Consenti trasferimenti nativi|Solo prelievi autorizzati|Budget|Regole|Aggiungi budget|Aggiungi regola|Rimuovi|Limite (unità base)|Scadenza in secondi|Contratto|Selettore funzione|Indirizzo|Prelievo|Token|Contratto destinazione (facoltativo)|Effetto|Consenti|Nega|Valore regola|Nota|Rimanente|Speso|Attività|Nessuna attività|Transazione|Messaggio firmato|Dati tipizzati firmati|Attività agente|Rivedi revoca|Preleva tutti i saldi al proprietario, sospendi l’agente e rimuovi limiti, regole e budget.|Avvia revoca|Riprendi revoca|Completato|In attesa|Preleva saldo|Sospendi agente|Rimuovi regola|Rimuovi budget|Revoca interrotta al passaggio indicato. I passaggi completati non saranno ripetuti.|Il prelievo potrebbe essere stato inviato. Verifica la transazione prima di riprendere.|Hash del prelievo confermato|Verifica prelievo|Saldo non disponibile'
  ),
  ar: catalog(
    'محافظ الوكلاء|إنشاء وكيل|المطالبة بوكيل|لا توجد محافظ وكلاء|رجوع|تحديث|جار التحميل|تعذر إكمال الطلب.|سجل الدخول بحساب المالك لإدارة محافظ الوكلاء.|جلسة المالك غير متاحة. أعد فتح الشاشة بعد تسجيل الدخول.|اسم الوكيل|ينزل ملف المفتاح مرة واحدة. احفظه سرا واحتفظ بنسخة احتياطية؛ لا تحتفظ الصفحة بنسخة.|تم إنشاء الوكيل وتسليم ملف المفتاح.|توقف الإنشاء. تحقق من قائمة الوكلاء قبل إعادة المحاولة.|معرف المالك|رمز المطالبة|اطلب من الوكيل التوقيع لهذا المعرف. الصق أو امسح JSON الذي يحتوي على did وexpires وsignature.|مسح الرمز|إيقاف المسح|تعذر قراءة الرمز بالكاميرا. الصقه بدلا من ذلك.|تحقق من القيم المدخلة.|تمت المطالبة بالوكيل|الرصيد|الوضع|قراءة فقط|تداول فقط|وصول كامل|متوقف|نشط|تمويل|سحب|إلغاء الصلاحية|إيقاف|استئناف|المبلغ (الوحدات الأساسية)|عنوان الرمز (فارغ لـ PAX)|الوجهة|المصدر|تأكيد التحويل|إلغاء|راجع المبلغ الدقيق والأصل وعنوان الوجهة الكامل قبل التأكيد.|نتيجة التحويل غير معروفة. تحقق من النشاط قبل تحويل آخر.|الحدود والسياسة|حفظ السياسة|تم الحفظ|حد المعاملة (wei)|الحد اليومي (wei)|حد الموافقة (الوحدات الأساسية)|طلبات في الدقيقة|ساعة إعادة الضبط اليومية (UTC)|السماح بالتحويلات الأصلية|السحب للعناوين المسموحة فقط|الميزانيات|القواعد|إضافة ميزانية|إضافة قاعدة|إزالة|الحد (الوحدات الأساسية)|تنتهي خلال ثوان|العقد|محدد الدالة|العنوان|السحب|الرمز|العقد المستهدف (اختياري)|التأثير|سماح|رفض|قيمة القاعدة|ملاحظة|المتبقي|المصروف|النشاط|لا يوجد نشاط|معاملة|رسالة موقعة|بيانات مكتوبة موقعة|نشاط الوكيل|مراجعة الإلغاء|اسحب كل الأرصدة إلى المالك وأوقف الوكيل وأزل حدود الإنفاق والقواعد والميزانيات.|بدء الإلغاء|استئناف الإلغاء|مكتمل|قيد الانتظار|سحب الرصيد|إيقاف الوكيل|إزالة القاعدة|إزالة الميزانية|توقف الإلغاء عند الخطوة المحددة. لن تتكرر الخطوات المكتملة.|قد يكون السحب قد أرسل. تحقق من معاملته قبل الاستئناف.|معرف معاملة السحب المؤكدة|التحقق من السحب|الرصيد غير متاح'
  ),
  hi: catalog(
    'एजेंट वॉलेट|एजेंट बनाएँ|एजेंट पर दावा करें|कोई एजेंट वॉलेट नहीं|वापस|रिफ्रेश|लोड हो रहा है|अनुरोध पूरा नहीं हो सका।|एजेंट वॉलेट प्रबंधित करने के लिए मालिक खाते में साइन इन करें।|मालिक का सत्र उपलब्ध नहीं है। साइन इन के बाद यह स्क्रीन फिर खोलें।|एजेंट का नाम|कुंजी फ़ाइल एक बार डाउनलोड होगी। इसे निजी रखें और बैकअप लें; पेज कोई प्रति नहीं रखता।|एजेंट बना दिया गया। कुंजी फ़ाइल सौंप दी गई।|बनाना रुक गया। फिर प्रयास करने से पहले एजेंट सूची जाँचें।|मालिक उपयोगकर्ता ID|दावा कोड|एजेंट से इस ID के लिए हस्ताक्षर कराएँ। did, expires और signature वाला JSON चिपकाएँ या स्कैन करें।|कोड स्कैन करें|स्कैन रोकें|कैमरा कोड नहीं पढ़ सका। कोड चिपकाएँ।|दर्ज मान जाँचें।|एजेंट पर दावा हो गया|शेष राशि|मोड|केवल पढ़ें|केवल ट्रेडिंग|पूरा एक्सेस|रुका हुआ|सक्रिय|धन जोड़ें|निकालें|निरस्त करें|रोकें|जारी रखें|राशि (मूल इकाइयाँ)|टोकन पता (PAX के लिए खाली)|गंतव्य|स्रोत|ट्रांसफर की पुष्टि करें|रद्द करें|पुष्टि से पहले सही राशि, संपत्ति और पूरा गंतव्य पता जाँचें।|ट्रांसफर का परिणाम अज्ञात है। दूसरे ट्रांसफर से पहले गतिविधि जाँचें।|सीमाएँ और नीति|नीति सहेजें|सहेजा गया|लेनदेन सीमा (wei)|दैनिक सीमा (wei)|अनुमोदन सीमा (मूल इकाइयाँ)|प्रति मिनट अनुरोध|दैनिक रीसेट घंटा (UTC)|मूल मुद्रा ट्रांसफर की अनुमति|केवल अनुमत पतों पर निकासी|बजट|नियम|बजट जोड़ें|नियम जोड़ें|हटाएँ|सीमा (मूल इकाइयाँ)|समाप्ति सेकंड में|कॉन्ट्रैक्ट|फ़ंक्शन चयनकर्ता|पता|निकासी|टोकन|लक्षित कॉन्ट्रैक्ट (वैकल्पिक)|प्रभाव|अनुमति दें|अस्वीकार करें|नियम मान|नोट|शेष|खर्च|गतिविधि|कोई गतिविधि नहीं|लेनदेन|संदेश हस्ताक्षरित|टाइप किया डेटा हस्ताक्षरित|एजेंट गतिविधि|निरस्तीकरण की समीक्षा|सभी शेष राशियाँ मालिक को निकालें, एजेंट रोकें और सीमाएँ, नियम व बजट हटाएँ।|निरस्तीकरण शुरू करें|निरस्तीकरण फिर शुरू करें|पूरा|लंबित|शेष राशि निकालें|एजेंट रोकें|नियम हटाएँ|बजट हटाएँ|निरस्तीकरण चिह्नित चरण पर रुका। पूरे चरण दोहराए नहीं जाएँगे।|यह निकासी भेजी गई हो सकती है। जारी रखने से पहले लेनदेन सत्यापित करें।|पुष्ट निकासी लेनदेन हैश|निकासी सत्यापित करें|शेष राशि उपलब्ध नहीं'
  ),
  ja: catalog(
    'エージェントウォレット|エージェントを作成|エージェントを取得|エージェントウォレットはありません|戻る|更新|読み込み中|リクエストを完了できませんでした。|所有者アカウントにログインして管理してください。|所有者セッションがありません。ログイン後にこの画面を開き直してください。|エージェント名|鍵ファイルは一度だけダウンロードされます。非公開で保管しバックアップしてください。このページには保存されません。|エージェントを作成し、鍵ファイルを渡しました。|作成が停止しました。再試行前にエージェント一覧を確認してください。|所有者ユーザーID|取得コード|このIDへの署名をエージェントに依頼し、did、expires、signatureを含むJSONを貼り付けるかスキャンしてください。|コードをスキャン|スキャンを停止|コードを読み取れませんでした。貼り付けてください。|入力値を確認してください。|エージェントを取得しました|残高|モード|読み取り専用|取引のみ|フルアクセス|一時停止中|有効|入金|出金|権限取消|一時停止|再開|金額（基本単位）|トークンアドレス（PAXは空欄）|送信先|送信元|送金を確認|キャンセル|確認前に正確な金額、資産、送信先の完全なアドレスを確認してください。|送金結果が不明です。次の送金前に履歴を確認してください。|制限とポリシー|ポリシーを保存|保存しました|取引上限（wei）|日次上限（wei）|承認上限（基本単位）|毎分リクエスト数|日次リセット時刻（UTC）|ネイティブ送金を許可|許可リストへの出金のみ|予算|ルール|予算を追加|ルールを追加|削除|上限（基本単位）|有効期限までの秒数|コントラクト|関数セレクター|アドレス|出金|トークン|対象コントラクト（任意）|効果|許可|拒否|ルールの値|メモ|残り|使用済み|履歴|履歴はありません|取引|メッセージ署名|型付きデータ署名|エージェント履歴|取消内容を確認|全残高を所有者へ出金し、エージェントを停止して上限、ルール、予算を削除します。|取消を開始|取消を再開|完了|待機中|残高を出金|エージェントを停止|ルールを削除|予算を削除|表示の手順で停止しました。完了した手順は繰り返しません。|出金済みの可能性があります。再開前に取引を確認してください。|確認済み出金の取引ハッシュ|出金を検証|残高を取得できません'
  ),
  ko: catalog(
    '에이전트 지갑|에이전트 만들기|에이전트 소유권 받기|에이전트 지갑 없음|뒤로|새로고침|불러오는 중|요청을 완료할 수 없습니다.|소유자 계정으로 로그인하여 지갑을 관리하세요.|소유자 세션이 없습니다. 로그인 후 화면을 다시 여세요.|에이전트 이름|키 파일은 한 번만 다운로드됩니다. 비공개로 보관하고 백업하세요. 이 페이지는 사본을 보관하지 않습니다.|에이전트를 만들고 키 파일을 전달했습니다.|생성이 중단되었습니다. 다시 시도하기 전에 에이전트 목록을 확인하세요.|소유자 사용자 ID|소유권 코드|에이전트에 이 ID의 서명을 요청하세요. did, expires, signature가 있는 JSON을 붙여넣거나 스캔하세요.|코드 스캔|스캔 중지|코드를 읽을 수 없습니다. 대신 붙여넣으세요.|입력값을 확인하세요.|소유권을 받았습니다|잔액|모드|읽기 전용|거래 전용|전체 접근|일시 중지됨|활성|입금|출금|권한 취소|일시 중지|재개|금액 (기본 단위)|토큰 주소 (PAX는 빈칸)|받는 주소|보내는 주소|이체 확인|취소|확인 전에 정확한 금액, 자산 및 전체 받는 주소를 검토하세요.|이체 결과를 알 수 없습니다. 다른 이체 전에 활동을 확인하세요.|한도 및 정책|정책 저장|저장됨|거래 한도 (wei)|일일 한도 (wei)|승인 한도 (기본 단위)|분당 요청 수|일일 초기화 시간 (UTC)|기본 통화 이체 허용|허용 목록으로만 출금|예산|규칙|예산 추가|규칙 추가|삭제|한도 (기본 단위)|만료까지 초|계약|함수 선택자|주소|출금|토큰|대상 계약 (선택)|효과|허용|거부|규칙 값|메모|남음|사용됨|활동|활동 없음|거래|메시지 서명|형식화 데이터 서명|에이전트 활동|취소 검토|모든 잔액을 소유자에게 출금하고 에이전트를 중지한 뒤 한도, 규칙 및 예산을 삭제합니다.|취소 시작|취소 재개|완료|대기 중|잔액 출금|에이전트 중지|규칙 삭제|예산 삭제|표시된 단계에서 취소가 중단되었습니다. 완료된 단계는 반복하지 않습니다.|이미 출금되었을 수 있습니다. 재개 전에 거래를 확인하세요.|확인된 출금 거래 해시|출금 검증|잔액을 확인할 수 없음'
  ),
};
export function getAgentWalletsMessages(locale: Locale): AgentWalletsMessages {
  return AGENT_WALLETS_MESSAGES[locale];
}
