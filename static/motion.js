(() => {
	"use strict";

	// Optional presentation only. No positions, form values or application state
	// are changed here; unsupported browsers retain the fully visible page.
	const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
	const canAnimate = typeof Element.prototype.animate === "function";
	const activeAnimations = new Set();
	const boardAnimations = new WeakMap();
	const revealed = new WeakSet();
	const easeOut = "cubic-bezier(0.23, 1, 0.32, 1)";
	const easeInOut = "cubic-bezier(0.77, 0, 0.175, 1)";
	let observer = null;

	function animate(element, keyframes, options, collection = null) {
		if (reducedMotion.matches || !canAnimate || !element.isConnected) return;
		const animation = element.animate(keyframes, options);
		activeAnimations.add(animation);
		collection?.add(animation);
		const cleanup = () => {
			activeAnimations.delete(animation);
			collection?.delete(animation);
		};
		animation.addEventListener("finish", cleanup, { once: true });
		animation.addEventListener("cancel", cleanup, { once: true });
		return animation;
	}

	function revealEntries(entries) {
		const groupDelays = new Map();
		for (const entry of entries) {
			if (!entry.isIntersecting) continue;
			const element = entry.target;
			observer?.unobserve(element);
			if (revealed.has(element)) continue;
			revealed.add(element);
			const group = element.closest("[data-reveal-group]");
			const step = group ? groupDelays.get(group) || 0 : 0;
			if (group) groupDelays.set(group, step + 1);
			animate(
				element,
				[
					{ opacity: 0, transform: "translateY(16px)" },
					{ opacity: 1, transform: "translateY(0)" },
				],
				{
					duration: 540,
					delay: Math.min(step, 4) * 60,
					easing: easeOut,
					fill: "backwards",
				},
			);
		}
	}

	function initReveals() {
		if (
			reducedMotion.matches ||
			!canAnimate ||
			typeof IntersectionObserver !== "function"
		) {
			return;
		}
		observer = new IntersectionObserver(revealEntries, {
			threshold: 0.08,
			rootMargin: "0px 0px -24px 0px",
		});
		for (const element of document.querySelectorAll("[data-reveal]")) {
			if (element.dataset.reveal !== "hero") observer.observe(element);
		}
	}

	function readPlacement(fen) {
		if (typeof fen !== "string") return null;
		const ranks = fen.trim().split(/\s+/)[0].split("/");
		if (ranks.length !== 8) return null;
		const cells = [];
		for (const rank of ranks) {
			const row = [];
			for (const token of rank) {
				if (/^[1-8]$/.test(token)) row.push(...Array(Number(token)).fill(""));
				else if (/^[prnbqkPRNBQK]$/.test(token)) row.push(token);
				else return null;
			}
			if (row.length !== 8) return null;
			cells.push(...row);
		}
		return cells;
	}

	function changedPieces(before, after) {
		const removed = new Map();
		const added = new Map();
		let changedCount = 0;
		for (let square = 0; square < 64; square++) {
			if (before[square] === after[square]) continue;
			changedCount++;
			for (const [piece, collection] of [
				[before[square], removed],
				[after[square], added],
			]) {
				if (!piece) continue;
				const positions = collection.get(piece) || [];
				positions.push(square);
				collection.set(piece, positions);
			}
		}
		const moves = [];
		for (const [piece, destinations] of added) {
			const origins = removed.get(piece);
			if (origins?.length === 1 && destinations.length === 1) {
				moves.push({ piece, from: origins[0], to: destinations[0] });
			}
		}
		return { moves, changedCount };
	}

	function fenPly(fen) {
		const fields = fen.trim().split(/\s+/);
		const fullmove = Number(fields[5]);
		if (
			!Number.isSafeInteger(fullmove) || fullmove < 1 ||
			!["w", "b"].includes(fields[1])
		) {
			return null;
		}
		return (fullmove - 1) * 2 + (fields[1] === "b" ? 1 : 0);
	}

	function isCastling(moves) {
		if (moves.length !== 2) return false;
		const king = moves.find((move) => move.piece.toLowerCase() === "k");
		const rook = moves.find((move) => move.piece.toLowerCase() === "r");
		if (!king || !rook) return false;
		if ((king.piece === "K") !== (rook.piece === "R")) return false;
		const base = king.piece === "K" ? 56 : 0;
		// Both forward and backward navigation through an actual castle.
		return [
			[base + 4, base + 6, base + 7, base + 5],
			[base + 4, base + 2, base, base + 3],
		].some(
			([kingFrom, kingTo, rookFrom, rookTo]) =>
				(king.from === kingFrom &&
					king.to === kingTo &&
					rook.from === rookFrom &&
					rook.to === rookTo) ||
				(king.from === kingTo &&
					king.to === kingFrom &&
					rook.from === rookTo &&
					rook.to === rookFrom),
		);
	}

	/**
	 * Call synchronously AFTER paintBoard has rendered nextFen.
	 * The board contains 64 .square children in visual order, each with .piece.
	 * Passing the same FEN (including on flip) produces no piece animation.
	 * Ambiguous jumps and alternative branches get a quiet fade, not invented moves.
	 */
	function animateBoard(board, prevFen, nextFen, flipped = false) {
		if (!(board instanceof Element)) return;
		const previousAnimations = boardAnimations.get(board);
		const interrupted = previousAnimations?.size > 0;
		for (const animation of previousAnimations || []) animation.cancel();
		previousAnimations?.clear();
		if (reducedMotion.matches || !canAnimate || interrupted) return;
		const before = readPlacement(prevFen);
		const after = readPlacement(nextFen);
		if (!before || !after) return;
		const { moves, changedCount } = changedPieces(before, after);
		if (!changedCount) return;
		const squares = Array.from(board.children).filter((element) =>
			element.classList.contains("square"),
		);
		if (squares.length !== 64) return;
		const animations = new Set();
		boardAnimations.set(board, animations);
		const beforePly = fenPly(prevFen);
		const afterPly = fenPly(nextFen);
		const adjacent = beforePly !== null && afterPly !== null &&
			Math.abs(afterPly - beforePly) === 1;
		const isSimpleMove = moves.length === 1 && changedCount <= 3;
		if (!adjacent || (!isSimpleMove && !(changedCount === 4 && isCastling(moves)))) {
			animate(
				board,
				[{ opacity: 0.78 }, { opacity: 1 }],
				{ duration: 160, easing: easeOut },
				animations,
			);
			return;
		}
		// Batch all layout reads before starting animations. No per-frame JS.
		const measurements = moves.map(({ from, to }) => {
			const origin = squares[flipped ? 63 - from : from];
			const destination = squares[flipped ? 63 - to : to];
			const piece = destination.querySelector(".piece");
			const originRect = origin.getBoundingClientRect();
			const destinationRect = destination.getBoundingClientRect();
			return {
				piece,
				x: originRect.left - destinationRect.left,
				y: originRect.top - destinationRect.top,
			};
		});
		for (const { piece, x, y } of measurements) {
			if (!piece) continue;
			animate(
				piece,
				[
					{ transform: `translate(${x}px, ${y}px)` },
					{ transform: "translate(0, 0)" },
				],
				{ duration: 240, easing: easeInOut },
				animations,
			);
		}
	}

	function handleMotionPreference() {
		if (!reducedMotion.matches) return;
		observer?.disconnect();
		for (const animation of activeAnimations) animation.cancel();
		activeAnimations.clear();
	}

	if (typeof reducedMotion.addEventListener === "function") {
		reducedMotion.addEventListener("change", handleMotionPreference);
	}
	window.NeuroChessMotion = Object.freeze({ animateBoard });
	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", initReveals, { once: true });
	} else {
		initReveals();
	}
})();
