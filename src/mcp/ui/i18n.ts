export type UiLang = "ru" | "en";

const CYRILLIC_RE = /[А-Яа-яЁё]/;

export function detectUiLang(sampleText?: string): UiLang {
	if (sampleText && CYRILLIC_RE.test(sampleText)) return "ru";
	if (typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("ru")) {
		return "ru";
	}
	return "en";
}

export interface UiStrings {
	// Question card
	waitingQuestion: string;
	roleProbe: string;
	roleRecall: string;
	rolePredict: string;
	roleCheck: string;
	roleAsk: string;
	modeMulti: string;
	modeSingle: string;
	modeText: string;
	yourAnswerLabel: string;
	yourAnswerPlaceholder: string;
	dontKnow: string;
	otherOption: string;
	otherPlaceholder: string;
	confidenceLabel: string;
	confidenceHint: (pct: number) => string;
	thinkOutLoudLabel: string;
	thinkOutLoudPlaceholder: string;
	skip: string;
	skipConfirm: string;
	submit: string;
	submitting: string;
	errNeedText: string;
	errNeedOption: string;
	errNeedOther: string;
	hotkeyHintQuiz: string;
	hotkeyHintText: string;
	statusCorrect: string;
	statusIncorrect: string;
	statusDontKnow: string;
	statusSkipped: string;
	statusSubmitted: string;
	explanationLabel: string;
	whyToggle: string;
	referenceAnswerLabel: string;
	yourSelectionLabel: string;
	correctOptionLabel: string;
	thoughtsQuoteLabel: string;

	// Problem card
	waitingProblem: string;
	practiceBadge: string;
	activeProblem: string;
	yourTrace: (count: number) => string;
	claimedPrefix: string;
	workStepsLabel: string;
	workStepsPlaceholder: string;
	finalAnswerLabel: string;
	finalAnswerPlaceholder: string;
	giveUp: string;
	shareThinking: string;
	submitSolution: string;
	errNeedWork: string;
	problemHotkeys: string;
	verdictLabel: string;
	modelSolutionLabel: string;
	nextProblem: string;
	retestQueued: string;
	targetsLabel: string;
	outcomeLabel: (outcome: string) => string;
	missClassLabel: (mc: string) => string;
	surrenderChatMessage: string;
	nextProblemChatMessage: string;

	// Plan panel
	lessonPlanTitle: string;
	visited: string;
	current: string;
	upcoming: string;
	refresh: string;
	fit: string;
	emptyPlan: string;
	noActivePlan: string;
	uncoveredBadge: (count: number) => string;
	allCoveredBadge: string;
	extractToGraph: string;
	nodeInspectorStatus: string;
	nodeInspectorQuestions: (count: number) => string;
	extractChatMessage: (sessionId: string) => string;

	// Graph explorer
	graphTitle: string;
	graphStats: (props: number, chains: number, sources: number) => string;
	loading: string;
	searchPlaceholder: string;
	allSources: string;
	noMatchingProps: string;
	tabPropositions: string;
	tabChains: string;
	tabSources: string;
	propositionsCount: (n: number) => string;
	loadMore: (remaining: number) => string;
	aliasesLabel: string;
	sourcesLabel: string;
	chainsLabel: string;
	backToList: string;
	deleteBtn: string;
	confirmDeletePrompt: (chainsCount: number) => string;
	confirmDeleteYes: string;
	cancel: string;
	practiceSelected: (n: number) => string;
	practiceCopiedToast: string;
	newFolder: string;
	folderNamePlaceholder: string;
	createBtn: string;
	renameBtn: string;
	moveToRoot: string;
	deleteSourcePreserve: string;
	deleteSourceAll: string;
	emptyChains: string;
	emptySources: string;
	selectedCount: (n: number) => string;
	clearSelection: string;

	// Cognitive engine overlays
	practiceDue: (n: number) => string;
	cognitiveStatsLine: (mastered: number, due: number, fragile: number, misconceptions: number) => string;
	masteryLabel: string;
	retentionLabel: string;
	dueLabel: string;
	dueNow: string;
	dueInDays: (days: number) => string;
	unscheduled: string;
	fireCreditLabel: (n: number) => string;
	misconceptionsLabel: string;
	weakPrereqsLabel: string;
	cogStatusLabel: (status: string) => string;
	cognitiveUpdateLabel: string;

	// Interactive sandbox (Predict -> Simulate)
	waitingSandbox: string;
	sandboxBadge: (kind: string) => string;
	predictionGateTitle: string;
	predictionPlaceholder: string;
	unlockSandbox: string;
	skipPrediction: string;
	errNeedPrediction: string;
	predictionLockedHint: string;
	stepOf: (cur: number, total: number) => string;
	prevStep: string;
	nextStep: string;
	playSteps: string;
	pauseSteps: string;
	stateVarsLabel: string;
	resetDefaults: string;
	sideBySide: string;
	singleFocus: string;
	worksWhenLabel: string;
	breaksWhenLabel: string;
	exampleLabel: string;
	sandboxPredMessage: (choice: string, conf?: number, correct?: boolean) => string;
}

const RU: UiStrings = {
	waitingQuestion: "Ожидание вопроса…",
	roleProbe: "Диагностика",
	roleRecall: "Вспоминание",
	rolePredict: "Прогноз",
	roleCheck: "Проверка",
	roleAsk: "Вопрос",
	modeMulti: "Выберите все подходящие",
	modeSingle: "Выберите один вариант",
	modeText: "Свободный ответ",
	yourAnswerLabel: "Ваш ответ и рассуждение",
	yourAnswerPlaceholder: "Объясните своими словами…",
	dontKnow: "Не знаю",
	otherOption: "Другое…",
	otherPlaceholder: "Напишите свой вариант…",
	confidenceLabel: "Уверенность",
	confidenceHint: (pct) =>
		pct === 0
			? "полная догадка"
			: pct <= 30
				? "слабая догадка"
				: pct <= 50
					? "50/50"
					: pct <= 70
						? "скорее уверен"
						: pct <= 90
							? "почти уверен"
							: "абсолютно уверен",
	thinkOutLoudLabel: "Мысли вслух (необязательно)",
	thinkOutLoudPlaceholder: "Поделитесь ходом рассуждений или сомнениями…",
	skip: "Пропустить",
	skipConfirm: "Нажмите ещё раз, чтобы пропустить",
	submit: "Ответить",
	submitting: "Отправка…",
	errNeedText: "Введите ответ или нажмите «Пропустить».",
	errNeedOption: "Выберите вариант ответа или «Не знаю».",
	errNeedOther: "Заполните поле «Другое…».",
	hotkeyHintQuiz: "1–9 / A–Z выбор · 0/? не знаю · ←/→ уверенность · ⌘/Ctrl+↵ отправить · Esc пропуск",
	hotkeyHintText: "⌘/Ctrl+↵ отправить · Esc пропуск",
	statusCorrect: "✓ Верно",
	statusIncorrect: "✗ Неверно",
	statusDontKnow: "Не знаю",
	statusSkipped: "Пропущено",
	statusSubmitted: "Отправлено",
	explanationLabel: "Объяснение",
	whyToggle: "Почему?",
	referenceAnswerLabel: "Эталонный ответ",
	yourSelectionLabel: "Ваш ответ",
	correctOptionLabel: "Правильный ответ",
	thoughtsQuoteLabel: "Мысли вслух",

	waitingProblem: "Ожидание практической задачи…",
	practiceBadge: "Практика",
	activeProblem: "Активная задача",
	yourTrace: (c) => `Ваши попытки (${c})`,
	claimedPrefix: "Ответ",
	workStepsLabel: "Ход решения / рассуждения",
	workStepsPlaceholder: "Запишите шаги решения, гипотезы или место, где возникло затруднение…",
	finalAnswerLabel: "Итоговый ответ (необязательно — оставьте пустым, если нужна подсказка)",
	finalAnswerPlaceholder: "Например: 42, или оставьте пустым для подсказки",
	giveUp: "Сдаться и показать решение",
	shareThinking: "Поделиться мыслями / Подсказка",
	submitSolution: "Отправить решение",
	errNeedWork: "Напишите ход решения или ответ перед отправкой.",
	problemHotkeys: "⌘/Ctrl+↵ отправить решение · ⇧+⌘/Ctrl+↵ попросить подсказку",
	verdictLabel: "Разбор",
	modelSolutionLabel: "Эталонное решение",
	nextProblem: "Следующая задача",
	retestQueued: "Повторная проверка",
	targetsLabel: "Целевые утверждения",
	outcomeLabel: (o) =>
		({
			solved: "Решено",
			solvedWithHints: "Решено с подсказками",
			surrendered: "Сдался",
			movedOn: "Пропущено",
			dismissed: "Закрыто",
		})[o] ?? o,
	missClassLabel: (mc) =>
		({
			cue: "триггер",
			discrimination: "различение",
			execution: "вычисление",
			careless: "невнимательность",
			structural: "структурный пробел",
		})[mc] ?? mc,
	surrenderChatMessage: "Сдаюсь по этой задаче — пожалуйста, завершите её и покажите эталонное решение.",
	nextProblemChatMessage: "Следующая задача",

	lessonPlanTitle: "План урока",
	visited: "Пройден",
	current: "Текущий",
	upcoming: "Впереди",
	refresh: "Обновить",
	fit: "Вместить",
	emptyPlan: "План пуст",
	noActivePlan: "Активного плана урока пока нет.",
	uncoveredBadge: (n) => `Новых шагов: ${n}`,
	allCoveredBadge: "Всё в графе",
	extractToGraph: "Сохранить в граф",
	nodeInspectorStatus: "Статус",
	nodeInspectorQuestions: (c) => `Вопросов по узлу: ${c}`,
	extractChatMessage: (sid) =>
		`Извлеки непокрытые шаги текущей учебной сессии (${sid}) в Knowledge Graph (вызови graph_session_digest, затем graph-extractor → graph-auditor → graph_merge_findings).`,

	graphTitle: "Граф знаний",
	graphStats: (p, c, s) => `${p} утверждений · ${c} цепочек вывода · ${s} источников`,
	loading: "Загрузка…",
	searchPlaceholder: "Поиск утверждений…",
	allSources: "Все источники",
	noMatchingProps: "Нет утверждений по фильтру.",
	tabPropositions: "Утверждения",
	tabChains: "Цепочки",
	tabSources: "Источники",
	propositionsCount: (n) => `Утверждения (${n})`,
	loadMore: (rem) => `Показать ещё (${rem})`,
	aliasesLabel: "Формулировки",
	sourcesLabel: "Источники",
	chainsLabel: "Цепочки вывода",
	backToList: "К списку",
	deleteBtn: "Удалить",
	confirmDeletePrompt: (c) =>
		c > 0
			? `Удалить утверждение? Будет затронуто цепочек вывода: ${c}.`
			: "Удалить это утверждение из графа?",
	confirmDeleteYes: "Да, удалить",
	cancel: "Отмена",
	practiceSelected: (n) => `Начать практику (${n})`,
	practiceCopiedToast: "Команда /practice скопирована в буфер обмена — вставьте её в чат.",
	newFolder: "Новая папка",
	folderNamePlaceholder: "Название папки…",
	createBtn: "Создать",
	renameBtn: "Переименовать",
	moveToRoot: "В корень",
	deleteSourcePreserve: "Убрать источник (сохранить граф)",
	deleteSourceAll: "Удалить источник и узлы",
	emptyChains: "Цепочек вывода пока нет.",
	emptySources: "Источников пока нет.",
	selectedCount: (n) => `Выбрано: ${n}`,
	clearSelection: "Сбросить",

	practiceDue: (n) => `Повторить к сроку (${n})`,
	cognitiveStatsLine: (m, d, f, mc) =>
		`Освоено: ${m} · К повторению: ${d} · Хрупкие: ${f}${mc > 0 ? ` · Заблуждений: ${mc}` : ""}`,
	masteryLabel: "Освоение (BKT)",
	retentionLabel: "Удержание (FSRS)",
	dueLabel: "Повтор",
	dueNow: "Пора сейчас",
	dueInDays: (days) => (days < 1 ? `через ${Math.max(1, Math.round(days * 24))} ч` : `через ${days.toFixed(1)} дн`),
	unscheduled: "не проверялось",
	fireCreditLabel: (n) => `FIRe авто-повторов: ${n}`,
	misconceptionsLabel: "Активные заблуждения",
	weakPrereqsLabel: "Слабые пререквизиты",
	cogStatusLabel: (s) =>
		({
			mastered: "Освоено",
			due: "Пора повторить",
			fragile: "Закрепление",
			misconception: "Заблуждение",
			unassessed: "Не проверялось",
		})[s] ?? s,
	cognitiveUpdateLabel: "Обновление памяти (BKT / FSRS / FIRe)",

	waitingSandbox: "Загрузка интерактивной песочницы…",
	sandboxBadge: (k) =>
		({
			stepper: "Пошаговый разбор",
			parametric: "Интерактивная симуляция",
			compare: "Сравнение",
		})[k] ?? k,
	predictionGateTitle: "Прогноз перед запуском",
	predictionPlaceholder: "Сформулируйте свой прогноз перед тем, как крутить симуляцию…",
	unlockSandbox: "Зафиксировать прогноз и открыть",
	skipPrediction: "Открыть без прогноза",
	errNeedPrediction: "Выберите вариант или напишите прогноз (либо откройте без прогноза).",
	predictionLockedHint: "Управление разблокируется сразу после прогноза.",
	stepOf: (c, tot) => `Шаг ${c} из ${tot}`,
	prevStep: "← Назад",
	nextStep: "Вперёд →",
	playSteps: "▶ Авто",
	pauseSteps: "⏸ Пауза",
	stateVarsLabel: "Состояние",
	resetDefaults: "Сбросить",
	sideBySide: "Рядом",
	singleFocus: "По вкладкам",
	worksWhenLabel: "Когда работает",
	breaksWhenLabel: "Когда ломается",
	exampleLabel: "Пример",
	sandboxPredMessage: (choice, conf, correct) => {
		const cStr = conf !== undefined ? ` (уверенность: ${conf}%)` : "";
		const vStr = correct === undefined ? "" : correct ? " — ✓ Верно" : " — ✗ Неверно";
		return `Прогноз в песочнице: ${choice}${cStr}${vStr}`;
	},
};

const EN: UiStrings = {
	waitingQuestion: "Waiting for question…",
	roleProbe: "Probe",
	roleRecall: "Recall",
	rolePredict: "Predict",
	roleCheck: "Check",
	roleAsk: "Question",
	modeMulti: "Select all that apply",
	modeSingle: "Select one",
	modeText: "Free response",
	yourAnswerLabel: "Your answer & reasoning",
	yourAnswerPlaceholder: "Explain in your own words…",
	dontKnow: "I don't know",
	otherOption: "Other…",
	otherPlaceholder: "Write your own answer…",
	confidenceLabel: "Confidence",
	confidenceHint: (pct) =>
		pct === 0
			? "pure guess"
			: pct <= 30
				? "low hunch"
				: pct <= 50
					? "50/50"
					: pct <= 70
						? "leaning sure"
						: pct <= 90
							? "pretty sure"
							: "certain",
	thinkOutLoudLabel: "Think out loud (optional)",
	thinkOutLoudPlaceholder: "Share how you reasoned about this or where you feel unsure…",
	skip: "Skip",
	skipConfirm: "Press again to skip",
	submit: "Submit answer",
	submitting: "Submitting…",
	errNeedText: "Please enter your answer (or click Skip).",
	errNeedOption: "Select an option or 'I don't know'.",
	errNeedOther: "Please fill in the 'Other…' field.",
	hotkeyHintQuiz: "1–9 / A–Z pick · 0/? don't know · ←/→ confidence · ⌘/Ctrl+↵ submit · Esc skip",
	hotkeyHintText: "⌘/Ctrl+↵ submit · Esc skip",
	statusCorrect: "✓ Correct",
	statusIncorrect: "✗ Incorrect",
	statusDontKnow: "I don't know",
	statusSkipped: "Skipped",
	statusSubmitted: "Submitted",
	explanationLabel: "Explanation",
	whyToggle: "Why?",
	referenceAnswerLabel: "Reference answer",
	yourSelectionLabel: "Your answer",
	correctOptionLabel: "Correct answer",
	thoughtsQuoteLabel: "Think out loud",

	waitingProblem: "Waiting for practice problem…",
	practiceBadge: "Practice",
	activeProblem: "Active problem",
	yourTrace: (c) => `Your trace (${c})`,
	claimedPrefix: "Claimed",
	workStepsLabel: "Think out loud / working steps",
	workStepsPlaceholder: "Write your reasoning, partial steps, or where you feel stuck…",
	finalAnswerLabel: "Final answer claim (optional — leave blank if asking for a nudge)",
	finalAnswerPlaceholder: "e.g. 42, or leave blank for a hint",
	giveUp: "Give up & show solution",
	shareThinking: "Share thinking / Ask hint",
	submitSolution: "Submit answer",
	errNeedWork: "Write your thinking or answer before sending.",
	problemHotkeys: "⌘/Ctrl+↵ submit answer · ⇧+⌘/Ctrl+↵ ask for a hint",
	verdictLabel: "Verdict",
	modelSolutionLabel: "Model Solution",
	nextProblem: "Next problem",
	retestQueued: "Retest queued",
	targetsLabel: "Target propositions",
	outcomeLabel: (o) =>
		({
			solved: "Solved",
			solvedWithHints: "Solved with hints",
			surrendered: "Surrendered",
			movedOn: "Moved on",
			dismissed: "Dismissed",
		})[o] ?? o,
	missClassLabel: (mc) => mc,
	surrenderChatMessage: "I surrender this problem — please conclude it and reveal the model solution.",
	nextProblemChatMessage: "Next problem",

	lessonPlanTitle: "Lesson Plan",
	visited: "Visited",
	current: "Current",
	upcoming: "Upcoming",
	refresh: "Refresh",
	fit: "Fit",
	emptyPlan: "Empty plan",
	noActivePlan: "No active teaching session plan yet.",
	uncoveredBadge: (n) => `${n} uncovered`,
	allCoveredBadge: "All in graph",
	extractToGraph: "Extract to Graph",
	nodeInspectorStatus: "Status",
	nodeInspectorQuestions: (c) => `Questions on node: ${c}`,
	extractChatMessage: (sid) =>
		`Extract the uncovered teaching steps of the current session (${sid}) into the Knowledge Graph (call graph_session_digest, then graph-extractor -> graph-auditor -> graph_merge_findings).`,

	graphTitle: "Knowledge Graph",
	graphStats: (p, c, s) => `${p} propositions · ${c} reasoning chains · ${s} sources`,
	loading: "Loading…",
	searchPlaceholder: "Search propositions…",
	allSources: "All sources",
	noMatchingProps: "No propositions match the filter.",
	tabPropositions: "Propositions",
	tabChains: "Chains",
	tabSources: "Sources",
	propositionsCount: (n) => `Propositions (${n})`,
	loadMore: (rem) => `Load more (${rem})`,
	aliasesLabel: "Aliases",
	sourcesLabel: "Sources",
	chainsLabel: "Reasoning chains",
	backToList: "Back to list",
	deleteBtn: "Delete",
	confirmDeletePrompt: (c) =>
		c > 0
			? `Delete this proposition? ${c} reasoning chain(s) will be affected.`
			: "Delete this proposition from the knowledge graph?",
	confirmDeleteYes: "Yes, delete",
	cancel: "Cancel",
	practiceSelected: (n) => `Practice selected (${n})`,
	practiceCopiedToast: "Copied /practice command to clipboard — paste it into chat.",
	newFolder: "New folder",
	folderNamePlaceholder: "Folder name…",
	createBtn: "Create",
	renameBtn: "Rename",
	moveToRoot: "Move to root",
	deleteSourcePreserve: "Remove source (keep graph)",
	deleteSourceAll: "Delete source & nodes",
	emptyChains: "No reasoning chains yet.",
	emptySources: "No sources yet.",
	selectedCount: (n) => `Selected: ${n}`,
	clearSelection: "Clear",

	practiceDue: (n) => `Practice due (${n})`,
	cognitiveStatsLine: (m, d, f, mc) =>
		`Mastered: ${m} · Due: ${d} · Fragile: ${f}${mc > 0 ? ` · Misconceptions: ${mc}` : ""}`,
	masteryLabel: "Mastery (BKT)",
	retentionLabel: "Retention (FSRS)",
	dueLabel: "Next review",
	dueNow: "Due now",
	dueInDays: (days) => (days < 1 ? `in ${Math.max(1, Math.round(days * 24))}h` : `in ${days.toFixed(1)}d`),
	unscheduled: "unscheduled",
	fireCreditLabel: (n) => `FIRe implicit reviews: ${n}`,
	misconceptionsLabel: "Active misconceptions",
	weakPrereqsLabel: "Weak prerequisites",
	cogStatusLabel: (s) =>
		({
			mastered: "Mastered",
			due: "Due",
			fragile: "Fragile",
			misconception: "Misconception",
			unassessed: "Unassessed",
		})[s] ?? s,
	cognitiveUpdateLabel: "Memory update (BKT / FSRS / FIRe)",

	waitingSandbox: "Loading interactive sandbox…",
	sandboxBadge: (k) =>
		({
			stepper: "Step-by-step",
			parametric: "Interactive simulation",
			compare: "Comparison",
		})[k] ?? k,
	predictionGateTitle: "Predict before simulating",
	predictionPlaceholder: "Write your prediction before unlocking the controls…",
	unlockSandbox: "Lock prediction & unlock",
	skipPrediction: "Explore directly",
	errNeedPrediction: "Pick an option or enter a prediction (or click Explore directly).",
	predictionLockedHint: "Controls unlock right after you commit your prediction.",
	stepOf: (c, tot) => `Step ${c} of ${tot}`,
	prevStep: "← Prev",
	nextStep: "Next →",
	playSteps: "▶ Play",
	pauseSteps: "⏸ Pause",
	stateVarsLabel: "State",
	resetDefaults: "Reset",
	sideBySide: "Side by side",
	singleFocus: "Tabbed",
	worksWhenLabel: "Works when",
	breaksWhenLabel: "Breaks when",
	exampleLabel: "Example",
	sandboxPredMessage: (choice, conf, correct) => {
		const cStr = conf !== undefined ? ` (confidence: ${conf}%)` : "";
		const vStr = correct === undefined ? "" : correct ? " — ✓ Correct" : " — ✗ Incorrect";
		return `Sandbox prediction: ${choice}${cStr}${vStr}`;
	},
};

export function stringsFor(lang: UiLang): UiStrings {
	return lang === "ru" ? RU : EN;
}

export interface HumanAnswerMessageInput {
	lang: UiLang;
	kind: "quiz" | "explain" | "ask";
	dismissed?: boolean;
	dontKnow?: boolean;
	selectedOptions?: Array<{ letter?: string; index: number; label: string }>;
	other?: string;
	text?: string;
	confidence?: number;
	correct?: boolean;
	thinking?: string;
}

/**
 * Format a clean, human-readable chat message for `app.sendMessage` with zero
 * raw JSON and zero internal `q_...` / `prob_...` IDs.
 */
export function formatLearnerAnswerMessage(input: HumanAnswerMessageInput): string {
	const s = stringsFor(input.lang);
	const isRu = input.lang === "ru";
	const lines: string[] = [];

	if (input.dismissed) {
		lines.push(isRu ? "Ответ: Пропущено" : "Answer: Skipped");
	} else if (input.dontKnow) {
		lines.push(isRu ? "Ответ: Не знаю" : "Answer: I don't know");
	} else if (input.selectedOptions && input.selectedOptions.length > 0) {
		const picks = input.selectedOptions
			.map((o) => `${o.letter ?? o.index}. ${o.label}`)
			.join("; ");
		const extraOther = input.other?.trim()
			? `; ${isRu ? "Другое" : "Other"}: ${input.other.trim()}`
			: "";
		const conf =
			input.kind === "quiz" && input.confidence !== undefined
				? ` (${isRu ? "уверенность" : "confidence"}: ${input.confidence}%)`
				: "";
		const verdict =
			input.kind === "quiz" && input.correct !== undefined
				? ` — ${input.correct ? s.statusCorrect : s.statusIncorrect}`
				: "";
		lines.push(`${isRu ? "Ответ" : "Answer"}: ${picks}${extraOther}${conf}${verdict}`);
	} else if (input.other?.trim()) {
		lines.push(`${isRu ? "Ответ" : "Answer"}: ${input.other.trim()}`);
	} else if (input.text?.trim()) {
		lines.push(`${isRu ? "Ответ" : "Answer"}: ${input.text.trim()}`);
	} else {
		lines.push(isRu ? "Ответ отправлен" : "Answer submitted");
	}

	if (input.thinking?.trim()) {
		lines.push(`${s.thoughtsQuoteLabel}: ${input.thinking.trim()}`);
	}

	return lines.join("\n");
}

export function formatPracticeAttemptMessage(input: {
	lang: UiLang;
	isClaim: boolean;
	thinking: string;
	claimedAnswer?: string;
	confidence?: number;
}): string {
	const isRu = input.lang === "ru";
	const confSuffix =
		input.isClaim && input.confidence !== undefined
			? ` (${isRu ? "уверенность" : "confidence"}: ${input.confidence}%)`
			: "";
	if (input.isClaim) {
		const claim = input.claimedAnswer?.trim();
		if (claim && claim !== input.thinking.trim()) {
			return isRu
				? `Итоговый ответ: ${claim}${confSuffix}\nХод решения:\n${input.thinking.trim()}`
				: `Final answer: ${claim}${confSuffix}\nWorking steps:\n${input.thinking.trim()}`;
		}
		return isRu
			? `Итоговый ответ${confSuffix}:\n${input.thinking.trim()}`
			: `Final answer${confSuffix}:\n${input.thinking.trim()}`;
	}
	return isRu
		? `Ход мыслей (нужна подсказка):\n${input.thinking.trim()}`
		: `Working trace (hint request):\n${input.thinking.trim()}`;
}
