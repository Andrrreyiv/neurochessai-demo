(() => {
	"use strict";
	const $ = (selector, scope = document) => scope.querySelector(selector);
	const $$ = (selector, scope = document) =>
		Array.from(scope.querySelectorAll(selector));
	const svgNS = "http://www.w3.org/2000/svg";
	const boardStates = new WeakMap();
	let keyboardNavigation = false;
	document.addEventListener("keydown", () => { keyboardNavigation = true; }, true);
	document.addEventListener("pointerdown", () => { keyboardNavigation = false; }, true);
	const examplePgn = "1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0";
	const initialFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
	const playedFen =
		"r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";
	const betterFen =
		"r1bqkbnr/pppp1p1p/2n3p1/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 4";
	let demo = null;
	try {
		demo = JSON.parse($("#demo-data")?.textContent || "null");
	} catch {
		/* static fallback remains usable */
	}
	const pieceNames = {
		p: "пешка",
		r: "ладья",
		n: "конь",
		b: "слон",
		q: "ферзь",
		k: "король",
	};
	const moveLabel = (move) =>
		`${move.move_number}${move.side === "black" ? "…" : "."} ${move.san}`;

	function paintBoard(board, fen, flipped = false, highlights = []) {
		if (!board || !fen) return;
		const cells = [];
		for (const row of fen.split(" ")[0].split("/")) {
			for (const char of row) {
				if (/^[1-8]$/.test(char)) cells.push(...Array(Number(char)).fill(""));
				else cells.push(char);
			}
		}
		if (cells.length !== 64) return;
		const previous = boardStates.get(board);
		const fragment = document.createDocumentFragment();
		const accessiblePieces = [];
		for (let visualIndex = 0; visualIndex < 64; visualIndex++) {
			const index = flipped ? 63 - visualIndex : visualIndex;
			const file = index % 8;
			const rank = 8 - Math.floor(index / 8);
			const squareName = String.fromCharCode(97 + file) + rank;
			const square = document.createElement("span");
			square.className = `square${(file + rank) % 2 === 1 ? " dark" : ""}${highlights.includes(squareName) ? " last-move" : ""}`;
			square.setAttribute("aria-hidden", "true");
			const piece = cells[index];
			if (piece) {
				const white = piece === piece.toUpperCase();
				const svg = document.createElementNS(svgNS, "svg");
				svg.setAttribute("viewBox", "0 0 64 64");
				svg.setAttribute("class", `piece ${white ? "white" : "black"}`);
				svg.setAttribute("aria-hidden", "true");
				const use = document.createElementNS(svgNS, "use");
				use.setAttribute("href", `#piece-${piece.toLowerCase()}`);
				svg.append(use);
				square.append(svg);
				accessiblePieces.push(
					`${white ? "Белые" : "Чёрные"}: ${pieceNames[piece.toLowerCase()]} ${squareName}`,
				);
			}
			if (visualIndex % 8 === 0) {
				const label = document.createElement("span");
				label.className = "coordinate rank";
				label.textContent = rank;
				square.append(label);
			}
			if (visualIndex >= 56) {
				const label = document.createElement("span");
				label.className = "coordinate file";
				label.textContent = String.fromCharCode(97 + file);
				square.append(label);
			}
			fragment.append(square);
		}
		board.replaceChildren(fragment);
		boardStates.set(board, { fen, flipped });
		if (previous && previous.flipped === flipped && !keyboardNavigation) {
			window.NeuroChessMotion?.animateBoard(board, previous.fen, fen, flipped);
		}
		board.setAttribute(
			"aria-label",
			`Шахматная позиция. ${accessiblePieces.join(". ")}`,
		);
	}

	const heroBoard = $("[data-hero-board]");
	if (heroBoard) {
		const scene = heroBoard.closest("[data-studio]") || heroBoard.parentElement;
		const vectors = $("[data-hero-vectors]");
		const threatLine = $("[data-threat-line]");
		const threatTarget = $("[data-threat-target]");
		const playButton = $("[data-hero-play]");
		const progress = $("[data-hero-progress]");
		const preference = matchMedia("(prefers-reduced-motion: reduce)");
		const duration = 460;
		const presentationAnimations = new Set();
		let frame = "played";
		let controller = null;
		let playing = false;
		let introClaimed = false;
		let sceneVisible = false;
		let vectorRevision = 0;
		// Every edge below is one legal move or the reversal of that move.
		// Alternate branches always return to the same position after 3. Qh5.
		const frames = {
			base: {
				fen: demo?.moves?.[4]?.fen || "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3",
				label: "3. Qh5 · ход чёрных",
				title: "Ферзь и слон смотрят на f7",
				comment: "Белые угрожают матом. Посмотрим, что меняет ответ чёрных.",
				progress: "Перед выбором хода",
				highlights: ["h5", "f7"],
				line: ["h5", "f7"],
			},
			played: {
				fen: demo?.moves?.[5]?.fen || playedFen,
				label: "3… Nf6?",
				title: "Конь вышел. Угроза осталась",
				comment: "Конь напал на ферзя, но белые успевают поставить мат на f7.",
				progress: "1 из 3 · Ход в партии",
				highlights: ["g8", "f6"],
				line: ["h5", "f7"],
			},
			mate: {
				fen: demo?.moves?.[6]?.fen || "r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4",
				label: "4. Qxf7#",
				title: "Один ответ решает партию",
				comment: "Ферзь ставит мат. Король не может взять его: поле f7 защищает слон c4.",
				progress: "2 из 3 · Последствие",
				highlights: ["h5", "f7"],
				line: ["c4", "f7"],
			},
			better: {
				fen: demo?.alternative?.fen || betterFen,
				label: "3… g6",
				title: "Сначала остановить угрозу",
				comment: "Пешка перекрывает диагональ к f7 и нападает на ферзя. У белых больше нет этого мата.",
				progress: "3 из 3 · Защита",
				highlights: ["g7", "g6"],
				line: ["g6", "h5"],
			},
		};
		const graph = {
			base: ["played", "better"],
			played: ["base", "mate"],
			mate: ["played"],
			better: ["base"],
		};

		function waitForStep(ms, signal) {
			if (signal.aborted) return Promise.resolve(false);
			return new Promise((resolve) => {
				const done = (ok) => {
					clearTimeout(timer);
					signal.removeEventListener("abort", aborted);
					resolve(ok);
				};
				const aborted = () => done(false);
				const timer = setTimeout(() => done(true), ms);
				signal.addEventListener("abort", aborted, { once: true });
			});
		}

		function animatePresentation(element, keyframes, options) {
			if (!element?.animate || preference.matches || document.hidden) return;
			const animation = element.animate(keyframes, options);
			presentationAnimations.add(animation);
			const remove = () => presentationAnimations.delete(animation);
			animation.addEventListener("finish", remove, { once: true });
			animation.addEventListener("cancel", remove, { once: true });
		}

		function squareCenter(square) {
			return [(square.charCodeAt(0) - 97) * 100 + 50, (8 - Number(square[1])) * 100 + 50];
		}

		function paintVectors(next, animate = true) {
			if (!vectors || !threatLine || !threatTarget) return;
			const [start, end] = frames[next].line.map(squareCenter);
			const dx = end[0] - start[0];
			const dy = end[1] - start[1];
			const distance = Math.hypot(dx, dy);
			const ux = dx / distance;
			const uy = dy / distance;
			// A short inset keeps the arrow from covering the centre of a piece.
			const tip = [end[0] - ux * 24, end[1] - uy * 24];
			const wingA = [tip[0] - ux * 20 - uy * 13, tip[1] - uy * 20 + ux * 13];
			const wingB = [tip[0] - ux * 20 + uy * 13, tip[1] - uy * 20 - ux * 13];
			threatLine.setAttribute("d", `M ${start[0]} ${start[1]} L ${tip[0]} ${tip[1]} M ${wingA[0]} ${wingA[1]} L ${tip[0]} ${tip[1]} L ${wingB[0]} ${wingB[1]}`);
			threatTarget.setAttribute("cx", String(end[0]));
			threatTarget.setAttribute("cy", String(end[1]));
			threatTarget.setAttribute("r", "34");
			vectors.dataset.state = next;
			vectors.setAttribute("aria-hidden", "true");
			vectors.removeAttribute("hidden");
			if (!animate) return;
			const length = threatLine.getTotalLength();
			animatePresentation(threatLine, [
				{ strokeDasharray: `${length}`, strokeDashoffset: `${length}`, opacity: 0.1 },
				{ strokeDasharray: `${length}`, strokeDashoffset: "0", opacity: 1 },
			], { duration: 400, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
			animatePresentation(threatTarget, [{ opacity: 0 }, { opacity: 1 }], { duration: 360, delay: 140, fill: "backwards" });
		}

		function setPlaying(value) {
			playing = value;
			if (!playButton) return;
			playButton.textContent = value ? "Остановить" : "Показать в движении";
			playButton.setAttribute("aria-pressed", String(value));
		}

		function cancelRun() {
			controller?.abort();
			controller = null;
			vectorRevision++;
			for (const animation of presentationAnimations) animation.cancel();
			presentationAnimations.clear();
			for (const animation of heroBoard.getAnimations?.({ subtree: true }) || []) animation.cancel();
			// Cancelling WAAPI leaves the already-rendered legal position visible.
			if (frames[frame]) paintVectors(frame, false);
			heroBoard.dispatchEvent(new CustomEvent("neurochess:stop"));
			setPlaying(false);
		}

		function renderFrame(next, animate = true) {
			const state = frames[next];
			if (!state) return;
			const previous = frame;
			frame = next;
			scene.dataset.state = next;
			const revision = ++vectorRevision;
			vectors?.setAttribute("hidden", "");
			paintBoard(heroBoard, state.fen, false, state.highlights);
			heroBoard.dataset.fen = state.fen;
			heroBoard.dataset.state = next;
			const mount = heroBoard.closest('.studio-board-mount');
			if (mount) {
				mount.dataset.posterState = next;
				const poster = mount.querySelector(`[data-board-poster="${next}"]`);
				if (poster?.complete) mount.classList.toggle('has-board-poster', !!poster.naturalWidth);
			}
			heroBoard.dataset.lastMove = JSON.stringify(state.highlights);
			heroBoard.dispatchEvent(new CustomEvent("neurochess:position", {
				detail: { fen: state.fen, lastMove: state.highlights, state: next,
					animate: animate && !keyboardNavigation && !preference.matches },
			}));
			for (const animation of heroBoard.getAnimations?.({ subtree: true }) || []) {
				if (!animate || preference.matches) animation.cancel();
				else animation.effect?.updateTiming({ duration });
			}
			const label = $("[data-hero-label]");
			if (label) {
				label.textContent = state.label;
				label.classList.toggle("success-label", next === "better");
			}
			const title = $("[data-hero-title]");
			const comment = $("[data-hero-comment]");
			if (title) title.textContent = state.title;
			if (comment) comment.textContent = state.comment;
			if (progress) progress.textContent = state.progress;
			$$("[data-hero-state]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.heroState === next)));
			if (!animate || preference.matches || previous === next) paintVectors(next, false);
			else setTimeout(() => {
				if (revision === vectorRevision && !document.hidden) paintVectors(next);
			}, duration + 60);
		}

		function pathTo(target) {
			const queue = [[frame]];
			const seen = new Set([frame]);
			while (queue.length) {
				const path = queue.shift();
				const current = path[path.length - 1];
				if (current === target) return path.slice(1);
				for (const next of graph[current]) {
					if (seen.has(next)) continue;
					seen.add(next);
					queue.push([...path, next]);
				}
			}
			return [];
		}

		async function travelTo(target, signal) {
			for (const next of pathTo(target)) {
				if (signal.aborted) return false;
				renderFrame(next);
				if (!await waitForStep(preference.matches ? 0 : duration + 180, signal)) return false;
			}
			return !signal.aborted;
		}

		function chooseState(target) {
			if (!frames[target]) return;
			introClaimed = true;
			cancelRun();
			const run = new AbortController();
			controller = run;
			void travelTo(target, run.signal).finally(() => {
				if (controller === run) controller = null;
			});
		}

		async function playStory() {
			introClaimed = true;
			cancelRun();
			const run = new AbortController();
			controller = run;
			setPlaying(true);
			try {
				if (!await travelTo("played", run.signal)) return;
				if (!await waitForStep(1600, run.signal)) return;
				if (!await travelTo("mate", run.signal)) return;
				if (!await waitForStep(2200, run.signal)) return;
				if (!await travelTo("base", run.signal)) return;
				if (!await waitForStep(1000, run.signal)) return;
				if (!await travelTo("better", run.signal)) return;
			} finally {
				if (controller === run) {
					controller = null;
					setPlaying(false);
				}
			}
		}

		async function enterScene() {
			if (introClaimed || preference.matches || document.hidden) return;
			introClaimed = true;
			const run = new AbortController();
			controller = run;
			try {
				// Let the editorial introduction finish before showing one move.
				if (!await waitForStep(1500, run.signal)) return;
				if (!sceneVisible) return;
				await travelTo("played", run.signal);
			} finally {
				if (controller === run) controller = null;
			}
		}

		$$("[data-hero-state]").forEach((button) => button.addEventListener("click", () => chooseState(button.dataset.heroState)));
		playButton?.addEventListener("click", () => {
			if (playing) cancelRun();
			else void playStory();
		});
		document.addEventListener("visibilitychange", () => {
			if (document.hidden) cancelRun();
		});
		preference.addEventListener?.("change", () => {
			if (preference.matches) {
				introClaimed = true;
				cancelRun();
				renderFrame("played", false);
			}
		});
		renderFrame(preference.matches || typeof IntersectionObserver !== "function" ? "played" : "base", false);
		if (typeof IntersectionObserver === "function") {
			const sceneObserver = new IntersectionObserver((entries) => {
				const entry = entries[0];
				sceneVisible = entry.isIntersecting && entry.intersectionRatio >= 0.2;
				if (sceneVisible) void enterScene();
				else if (controller) cancelRun();
			}, { threshold: [0, 0.2, 0.5] });
			sceneObserver.observe(scene);
		}
	}

	function buildMoveButtons(container, moves, onSelect) {
		container.replaceChildren();
		moves.forEach((move, index) => {
			const button = document.createElement("button");
			button.type = "button";
			button.dataset.index = index;
			button.setAttribute("aria-label", `Позиция после ${moveLabel(move)}`);
			const number = document.createElement("span");
			number.className = "move-number";
			number.textContent = `${move.move_number}${move.side === "black" ? "…" : "."}`;
			button.append(number, document.createTextNode(move.san));
			button.addEventListener("click", () => onSelect(index));
			container.append(button);
		});
	}
	function selectMove(container, index) {
		$$("button", container).forEach((button) =>
			button.setAttribute(
				"aria-current",
				String(Number(button.dataset.index) === index),
			),
		);
	}

	if ($("[data-report]") && demo?.moves?.length) {
		let index = Math.min(5, demo.moves.length - 1);
		let flipped = true;
		let alternative = false;
		const board = $("[data-report-board]");
		const moveList = $("[data-report-moves]");
		const commentaries = [
			[
				"1. e4",
				"Белые занимают центр.",
				"Пешка открывает дорогу слону и ферзю. Скоро обе фигуры будут участвовать в атаке на короля.",
			],
			[
				"1… e5",
				"Чёрные отвечают в центре.",
				"Ход открывает линии для развития. Пока у чёрных есть время спокойно вывести фигуры и следить за планом соперника.",
			],
			[
				"2. Bc4",
				"Слон смотрит на f7.",
				"Поле f7 рядом с чёрным королём защищено только самим королём. Запомните направление взгляда белого слона.",
			],
			[
				"2… Nc6",
				"Конь защищает пешку e5.",
				"Это развитие фигуры и поддержка центра. После следующего хода белых появится конкретная угроза, на которую нужно ответить.",
			],
			[
				"3. Qh5",
				"Теперь угрожает мат.",
				"Ферзь и слон атакуют f7 вместе. Если чёрные не защитятся, белые сыграют Qxf7#.",
			],
			[
				"Ключевой момент · 3… Nf6?",
				"Развитие фигуры не отменяет угрозу.",
				"Конь нападает на ферзя, но белые успевают поставить мат ходом Qxf7#. Ферзя на f7 поддерживает слон c4.",
			],
			[
				"4. Qxf7#",
				"Угроза стала матом.",
				"Ферзь атакует короля с f7. Король не может взять ферзя: его защищает слон c4. Спастись от шаха уже нельзя.",
			],
		];
		function renderReport(nextIndex = index, nextAlternative = false) {
			index = nextIndex;
			alternative = nextAlternative;
			let fen = index < 0 ? demo.initial_fen : demo.moves[index].fen;
			let title = "Перед первым ходом.";
			let comment =
				"Начальная позиция. Пролистайте партию, чтобы увидеть, как возникает угроза полю f7.";
			let label = "Начальная позиция";
			let highlights = [];
			if (index >= 0) {
				[label, title, comment] = commentaries[index] || [
					moveLabel(demo.moves[index]),
					"Позиция на доске.",
					demo.moves[index].comment ||
						"Следующий ход продолжает учебную партию.",
				];
				if (index === 5) highlights = ["g8", "f6"];
				if (index === 6) highlights = ["h5", "f7"];
			}
			if (alternative) {
				fen = demo.alternative?.fen || betterFen;
				label = "Вариант защиты · 3… g6";
				title = "Угроза остановлена.";
				comment =
					"Пешка перекрывает диагональ от ферзя h5 к f7 и нападает на ферзя. Белым нужно выбирать новое продолжение.";
				highlights = ["g7", "g6"];
			}
			paintBoard(board, fen, flipped, highlights);
			const playerLabels = $$(".player-line>span:first-child");
			playerLabels.forEach((element, playerIndex) => {
				const isBlack = playerIndex === 0 ? !flipped : flipped;
				const dot = document.createElement("i");
				dot.className = `piece-dot ${isBlack ? "black-dot" : "white-dot"}`;
				dot.setAttribute("aria-hidden", "true");
				element.replaceChildren(
					dot,
					document.createTextNode(isBlack ? "Чёрные" : "Белые"),
				);
				if (isBlack) {
					const ownSide = document.createElement("small");
					ownSide.textContent = "Ваша сторона";
					element.append(ownSide);
				}
			});
			$("[data-report-kind]").textContent = label;
			$("[data-report-kind]").classList.toggle("success-label", alternative);
			$("[data-report-title]").textContent = title;
			$("[data-report-comment]").textContent = comment;
			$("[data-report-position]").textContent = alternative
				? "Вариант: 3… g6"
				: index < 0
					? "Начальная позиция"
					: moveLabel(demo.moves[index]);
			$("[data-report-alternative]").setAttribute(
				"aria-pressed",
				String(alternative),
			);
			$("[data-report-alternative]").textContent = alternative
				? "Вернуться к партии"
				: "Показать защиту 3… g6";
			$("[data-alternative-note]").hidden = !alternative;
			$("[data-report-prev]").disabled = index < 0 && !alternative;
			$("[data-report-first]").disabled = index < 0 && !alternative;
			$("[data-report-next]").disabled =
				index >= demo.moves.length - 1 && !alternative;
			$("[data-report-last]").disabled =
				index >= demo.moves.length - 1 && !alternative;
			selectMove(moveList, alternative ? -2 : index);
		}
		function showBoardOnMobile() {
			if (!window.matchMedia("(max-width: 800px)").matches) return;
			const rect = board.getBoundingClientRect();
			if (rect.top < 0 || rect.bottom > window.innerHeight) {
				board.scrollIntoView({
					block: "start",
					behavior: keyboardNavigation || window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
				});
			}
		}
		buildMoveButtons(moveList, demo.moves, (next) => {
			renderReport(next);
			showBoardOnMobile();
		});
		$("[data-report-first]").addEventListener("click", () => renderReport(-1));
		$("[data-report-last]").addEventListener("click", () =>
			renderReport(demo.moves.length - 1),
		);
		$("[data-report-prev]").addEventListener("click", () =>
			renderReport(alternative ? 5 : Math.max(-1, index - 1)),
		);
		$("[data-report-next]").addEventListener("click", () =>
			renderReport(
				alternative ? 5 : Math.min(demo.moves.length - 1, index + 1),
			),
		);
		$("[data-report-alternative]").addEventListener("click", () => {
			renderReport(5, !alternative);
			showBoardOnMobile();
		});
		$("[data-flip-board]").addEventListener("click", () => {
			flipped = !flipped;
			renderReport(index, alternative);
		});
		renderReport();
	}

	if (!$("#pgn-form")) return;
	const form = $("#pgn-form");
	const pgnInput = $("#pgn-text");
	const status = $("#form-status");
	const draftKey = "neurochess-pgn-draft-v1";
	const draftLifetime = 7 * 24 * 60 * 60 * 1000;
	let validationRevision = 0;
	let fileReadSequence = 0;
	let activeValidation = null;
	const selectedSide = () =>
		$('input[name="player-side"]:checked')?.value || "white";
	function invalidateResult() {
		validationRevision += 1;
		fileReadSequence += 1;
		activeValidation?.abort();
		$("#validation-result").hidden = true;
		setStatus("");
	}
	const setStatus = (text, kind = "") => {
		status.textContent = text;
		status.className = `form-status ${kind}`;
		status.hidden = !text;
	};
	function sourceTab(name, focus = false) {
		$$("[data-source]").forEach((button) => {
			const active = button.dataset.source === name;
			button.setAttribute("aria-selected", String(active));
			button.tabIndex = active ? 0 : -1;
			if (active && focus) button.focus();
		});
		$$(".source-panel").forEach(
			(panel) => (panel.hidden = panel.id !== `source-${name}`),
		);
		invalidateResult();
	}
	$$("[data-source]").forEach((button, index, buttons) => {
		button.addEventListener("click", () => sourceTab(button.dataset.source));
		button.addEventListener("keydown", (event) => {
			let next = null;
			if (event.key === "ArrowRight") next = (index + 1) % buttons.length;
			if (event.key === "ArrowLeft")
				next = (index - 1 + buttons.length) % buttons.length;
			if (event.key === "Home") next = 0;
			if (event.key === "End") next = buttons.length - 1;
			if (next !== null) {
				event.preventDefault();
				sourceTab(buttons[next].dataset.source, true);
			}
		});
	});
	$$("[data-go-pgn]").forEach((button) =>
		button.addEventListener("click", () => {
			sourceTab("pgn", true);
			pgnInput.focus();
		}),
	);
	function saveDraft() {
		try {
			if (pgnInput.value) {
				localStorage.setItem(
					draftKey,
					JSON.stringify({ pgn: pgnInput.value, savedAt: Date.now() }),
				);
			} else {
				localStorage.removeItem(draftKey);
			}
		} catch {
			$("#draft-note").textContent =
				"Автосохранение недоступно. Сохраните запись перед закрытием страницы.";
		}
	}
	try {
		const storedDraft = localStorage.getItem(draftKey);
		const draft = storedDraft ? JSON.parse(storedDraft) : null;
		const draftAge = draft ? Date.now() - draft.savedAt : NaN;
		if (
			draft &&
			typeof draft.pgn === "string" &&
			draftAge >= 0 &&
			draftAge < draftLifetime
		) {
			pgnInput.value = draft.pgn;
			$("#draft-note").textContent =
				"Черновик восстановлен. Хранится только на этом устройстве до 7 дней.";
		} else if (storedDraft) {
			localStorage.removeItem(draftKey);
		}
	} catch {
		$("#draft-note").textContent =
			"Черновик доступен, пока открыта эта страница.";
		try {
			localStorage.removeItem(draftKey);
		} catch {
			/* storage may be unavailable */
		}
	}
	$("#clear-draft").addEventListener("click", () => {
		pgnInput.value = "";
		invalidateResult();
		try {
			localStorage.removeItem(draftKey);
			setStatus("Черновик удалён с этого устройства.");
		} catch {
			setStatus(
				"Поле очищено. Браузер не даёт доступ к сохранённым данным; их можно удалить в настройках сайта.",
			);
		}
		pgnInput.focus();
	});
	pgnInput.addEventListener("input", () => {
		saveDraft();
		invalidateResult();
	});
	$$('input[name="player-side"]').forEach((radio) =>
		radio.addEventListener("change", invalidateResult),
	);
	$("#fill-example").addEventListener("click", () => {
		pgnInput.value = examplePgn;
		saveDraft();
		invalidateResult();
		pgnInput.focus();
	});
	$("#pgn-file").addEventListener("change", async (event) => {
		const file = event.target.files?.[0];
		if (!file) return;
		invalidateResult();
		const selectionSequence = fileReadSequence;
		if (file.size > 100000) {
			setStatus(
				"Файл слишком большой. Выберите одну партию в файле до 100 КБ.",
				"error",
			);
			event.target.value = "";
			return;
		}
		try {
			const text = await file.text();
			if (selectionSequence !== fileReadSequence) return;
			pgnInput.value = text;
			saveDraft();
			invalidateResult();
			setStatus(`Файл «${file.name}» открыт. Теперь можно проверить ходы.`);
		} catch {
			if (selectionSequence !== fileReadSequence) return;
			setStatus(
				"Не получилось прочитать файл. Попробуйте скопировать его текст в поле PGN.",
				"error",
			);
		}
		event.target.value = "";
	});
	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		if (form.dataset.staticDemo === "true") {
			setStatus("В демо доступен учебный разбор. Проверка своей партии появится после подключения сервера.");
			return;
		}
		if (!pgnInput.value.trim()) {
			setStatus("Добавьте ходы партии или вставьте учебный пример.", "error");
			pgnInput.focus();
			return;
		}
		const requestRevision = validationRevision;
		const requestSide = selectedSide();
		const button = $("#validate-button");
		button.disabled = true;
		button.textContent = "Проверяем ходы…";
		form.setAttribute("aria-busy", "true");
		setStatus("Проверяем, что все ходы можно воспроизвести на доске.");
		$("#validation-result").hidden = true;
		const controller = new AbortController();
		activeValidation?.abort();
		activeValidation = controller;
		const timer = window.setTimeout(() => controller.abort(), 20000);
		try {
			const response = await fetch("/api/validate-pgn", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ pgn: pgnInput.value }),
				signal: controller.signal,
			});
			const result = await response.json();
			if (
				requestRevision !== validationRevision ||
				activeValidation !== controller
			)
				return;
			if (!response.ok || !result.ok)
				throw new Error(
					result.error ||
						"Не получилось проверить запись. Проверьте формат PGN и попробуйте ещё раз.",
				);
			if (!Array.isArray(result.moves) || !result.moves.length)
				throw new Error(
					"В записи не найдено ходов. Вставьте PGN одной сыгранной партии.",
				);
			setStatus(
				"Ходы проверены. Ниже можно пролистать партию на доске.",
				"success",
			);
			showValidated(result, requestSide);
		} catch (error) {
			if (
				requestRevision === validationRevision &&
				activeValidation === controller
			)
				setStatus(
					error.name === "AbortError"
						? "Проверка заняла слишком много времени. Запись сохранена, попробуйте ещё раз."
						: error instanceof SyntaxError
							? "Сервер не смог завершить проверку. Попробуйте ещё раз через минуту."
							: error instanceof TypeError
								? "Не удалось связаться с сервером. Проверьте соединение и попробуйте снова."
								: error.message,
					"error",
				);
		} finally {
			window.clearTimeout(timer);
			if (activeValidation === controller) {
				activeValidation = null;
				button.disabled = false;
				button.textContent = "Проверить партию →";
				form.removeAttribute("aria-busy");
			}
		}
	});
	function showValidated(result, side) {
		const section = $("#validation-result");
		const board = $("[data-validated-board]");
		const moves = $("[data-validation-moves]");
		let index = result.moves.length - 1;
		$("#validation-summary").textContent =
			`${result.moves.length} полуходов. Ваша сторона: ${side === "black" ? "чёрные" : "белые"}. Пролистайте запись и сверьте позиции с вашей партией.`;
		const render = (next) => {
			index = next;
			paintBoard(
				board,
				index < 0 ? result.initial_fen : result.moves[index].fen,
				side === "black",
			);
			$("[data-validation-label]").textContent =
				index < 0 ? "Начальная позиция" : moveLabel(result.moves[index]);
			selectMove(moves, index);
			$("[data-validation-prev]").disabled = index < 0;
			$("[data-validation-next]").disabled = index >= result.moves.length - 1;
		};
		buildMoveButtons(moves, result.moves, render);
		$("[data-validation-prev]").onclick = () => render(Math.max(-1, index - 1));
		$("[data-validation-next]").onclick = () =>
			render(Math.min(result.moves.length - 1, index + 1));
		section.hidden = false;
		render(index);
		section.focus({ preventScroll: true });
		section.scrollIntoView({
			block: "start",
			behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
				? "instant"
				: "smooth",
		});
	}
	let photos = [];
	$("#photo-files").addEventListener("change", (event) => {
		const selected = Array.from(event.target.files || []);
		const problems = [];
		for (const file of selected) {
			if (photos.length >= 8) {
				problems.push("Можно выбрать не больше 8 фотографий.");
				break;
			}
			if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
				problems.push(`«${file.name}»: нужен JPG, PNG или WebP.`);
				continue;
			}
			if (file.size > 10 * 1024 * 1024) {
				problems.push(`«${file.name}»: размер больше 10 МБ.`);
				continue;
			}
			photos.push({ file, url: URL.createObjectURL(file) });
		}
		event.target.value = "";
		renderPhotos();
		setStatus(problems.join(" "), problems.length ? "error" : "");
	});
	function renderPhotos() {
		const container = $("#photo-previews");
		container.replaceChildren();
		photos.forEach((photo, index) => {
			const card = document.createElement("div");
			card.className = "photo-card";
			const image = document.createElement("img");
			image.src = photo.url;
			image.alt = `Страница ${index + 1}: ${photo.file.name}`;
			const name = document.createElement("p");
			name.textContent = `${index + 1}. ${photo.file.name}`;
			const remove = document.createElement("button");
			remove.type = "button";
			remove.textContent = "Убрать";
			remove.setAttribute("aria-label", `Убрать фотографию ${photo.file.name}`);
			remove.addEventListener("click", () => {
				URL.revokeObjectURL(photo.url);
				photos.splice(index, 1);
				renderPhotos();
			});
			const actions = document.createElement("div");
			actions.className = "photo-actions";
			for (const [direction, label] of [
				[-1, "↑"],
				[1, "↓"],
			]) {
				const reorder = document.createElement("button");
				reorder.type = "button";
				reorder.textContent = label;
				reorder.setAttribute(
					"aria-label",
					`Переместить фотографию ${index + 1} ${direction < 0 ? "раньше" : "позже"}`,
				);
				reorder.disabled =
					index + direction < 0 || index + direction >= photos.length;
				reorder.addEventListener("click", () => {
					[photos[index], photos[index + direction]] = [
						photos[index + direction],
						photos[index],
					];
					renderPhotos();
				});
				actions.append(reorder);
			}
			actions.append(remove);
			card.append(image, name, actions);
			container.append(card);
		});
	}
	window.addEventListener("pagehide", () =>
		photos.forEach((photo) => URL.revokeObjectURL(photo.url)),
	);
	// Enable only after handlers are installed; no native GET can expose the PGN.
	$("[data-script-controls]").disabled = false;
})();
