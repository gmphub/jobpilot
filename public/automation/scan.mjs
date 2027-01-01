#!/usr/bin/env node
/**
 * GMP JobPilot — scheduled job scanner
 *
 * Runs on Node 20+ with no dependencies. Fetches public remote-job sources, keeps Learning Experience Design / Instructional Design roles,
 * scores them with the same engine and weights as the app (src/lib/scoring.ts), and writes:
 *   data/jobs.json    machine-readable feed (import it into the app)
 *   data/digest.md    human-readable digest (used as a GitHub step summary)
 *
 * Usage:
 *   node public/automation/scan.mjs
 *   node public/automation/scan.mjs --min-score 50 --out ./data
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
// Generated with pnpm generate:automation. Edit scripts/scan-template.mjs and src/lib.
var rules = (function(exports) {
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
	// src/lib/posting.ts
	function posting(url) {
		try {
			const u = new URL(url);
			if (u.protocol !== "https:" || u.username || u.password || u.port) return;
			const path = u.pathname.replace(/\/$/, "");
			if (u.host === "himalayas.app" && /^\/companies\/[\w.-]+\/jobs\/[\w.-]+$/.test(path)) return {
				site: "himalayas",
				key: u.host + path
			};
			if (u.host === "jobs.uxjobs.io" && /^\/jobs\/[\w.-]+-[a-z0-9]{6,}$/i.test(path)) return {
				site: "uxjobs",
				key: u.host + path
			};
			if (/^[a-z0-9-]+\.bamboohr\.com$/.test(u.host) && /^\/careers\/\d+(?:\/apply)?$/.test(path)) return {
				site: "bamboohr",
				key: u.host + path.replace(/\/apply$/, "")
			};
			if (u.hostname === "weworkremotely.com" && /^\/remote-jobs\/[a-z0-9-]+$/.test(path)) return {
				site: "wwr",
				key: "wwr" + path
			};
			if (["www.linkedin.com", "linkedin.com"].includes(u.hostname)) {
				const match = path.match(/^\/jobs\/view\/(?:[\w-]+-)?(\d+)$/);
				if (match && (!u.searchParams.has("currentJobId") || u.searchParams.get("currentJobId") === match[1])) return {
					site: "linkedin",
					key: "linkedin/" + match[1]
				};
			}
			if (/^jobs(\.eu)?\.lever\.co$/.test(u.hostname) && /^\/[\w.-]+\/[\w-]+(\/apply)?$/.test(path)) return {
				site: "lever",
				key: u.host + path.replace(/\/apply$/, "")
			};
			if (/^(job-boards|boards)(\.eu)?\.greenhouse\.io$/.test(u.hostname) && /^\/[\w.-]+\/jobs\/\d+$/.test(path)) return {
				site: "greenhouse",
				key: "greenhouse" + path
			};
			if (/^(www\.)?veriff\.com$/.test(u.hostname)) {
				const match = path.match(/^\/careers\/position\/(\d+)$/);
				const greenhouseId = u.searchParams.get("gh_jid");
				if (match && (!greenhouseId || greenhouseId === match[1])) return {
					site: "greenhouse",
					key: `greenhouse/veriff/jobs/${match[1]}`
				};
			}
			if (u.host === "jobs.ashbyhq.com" && /^\/[\w.-]+\/[\w-]+(\/application)?$/.test(path)) return {
				site: "ashby",
				key: u.host + path.replace(/\/application$/, "")
			};
		} catch {
			return;
		}
	}
	/** Board-only identity for application history and duplicate suppression.
	* Jobicy is deliberately not a submission destination recognized by posting(). */
	function applicationBoardKey(url) {
		if (typeof url !== "string") return;
		const listing = posting(url);
		if (listing) return [
			"linkedin",
			"wwr",
			"himalayas",
			"uxjobs"
		].includes(listing.site) ? listing.key : void 0;
		const jobicy = /^https:\/\/jobicy\.com\/jobs\/(\d+)-[a-z0-9]+(?:-[a-z0-9]+)*\/?(?:[?#]\S*)?$/i.exec(url);
		if (jobicy) return "jobicy/" + jobicy[1];
	}
	function teamtailorHost(tenant) {
		if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(tenant) || /^(?:www|jobs?|careers?|apply|api|admin|support|app|company|unknown|remote|confidential)$/.test(tenant)) return;
		if (tenant === "belka") return "careers.belkadigital.com";
		if (tenant === "investengine") return "careers.investengine.com";
		return tenant + ".teamtailor.com";
	}
	/** Identity only. This does not expand the runner's batch approval list. */
	function applicationPortalKey(raw) {
		if (typeof raw !== "string") return;
		if (/[?#]/.test(raw)) try {
			const url = new URL(raw);
			if (url.hash && !["#app", "#apply"].includes(url.hash)) return;
			if ([...url.searchParams.keys()].some((k) => !/^(?:utm_(?:source|medium|campaign|content|term)|ref|source)$/i.test(k))) return;
		} catch {
			return;
		}
		const path = raw.split(/[?#]/, 1)[0].replace(/\/$/, "");
		const personio = /^https:\/\/([a-z0-9-]+)\.jobs\.personio\.(?:de|com)\/job\/([1-9]\d{2,13})(?:\/apply)?$/.exec(path);
		if (personio) return personio[1] + ".jobs.personio.com/job/" + personio[2];
		if (/^https:\/\/www\.careers-page\.com\/[a-z0-9-]+\/job\/[A-Z0-9]{6,20}(?:\/apply)?$/.test(path) || /^https:\/\/[a-z0-9-]+\.careers-page\.com\/jobs\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?:\/apply)?$/.test(path)) return path.slice(8).replace(/\/apply$/, "");
		const career = /^https:\/\/([a-z0-9-]+\.teamtailor\.com|careers\.investengine\.com|careers\.belkadigital\.com)\/jobs\/([1-9]\d{4,12})-[a-z0-9]+(?:-[a-z0-9]+)*(?:\/applications\/new)?$/.exec(path);
		if (career) return career[1] + "/jobs/" + career[2];
		if (/^https:\/\/[a-z0-9-]+\.applytojob\.com\/apply\/[a-zA-Z0-9]{6,32}\/[\w-]+$/.test(path)) return path.slice(8).split("/").slice(0, 3).join("/");
		if (/^https:\/\/jobs\.dou\.ua\/companies\/[a-z0-9-]+\/vacancies\/\d+$/.test(path)) return path.slice(8);
		if (/^https:\/\/[a-z0-9-]+\.recruitee\.com\/o\/[a-z0-9-]+(?:\/c\/new)?$/.test(path)) return path.slice(8).replace(/\/c\/new$/, "");
		if (/^https:\/\/apply\.workable\.com\/[a-z0-9-]+\/j\/[A-Za-z0-9]+(?:\/apply)?$/.test(path)) return path.slice(8).replace(/\/apply$/, "");
		if (/^https:\/\/jobs\.smartrecruiters\.com\/[\w-]+\/\d{6,}-[\w-]+$/.test(path)) return path.slice(8).split(/-(?=[^/]+$)/)[0];
	}
	// src/lib/text.ts
	function stripHtml(html) {
		if (!html) return "";
		return html.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<\/(p|div|li|h[1-6]|br)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<li[^>]*>/gi, "• ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
	}
	/** Single-line plain text for evidence snippets: no tags, and no half tag left by cutting a sentence at a "." inside a URL. */
	function plainEvidence(value) {
		if (!value) return "";
		return stripHtml(value).replace(/<[^>]*$/, "").replace(/\s+/g, " ").trim();
	}
	function normalize(value) {
		return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'").replace(/[“”]/g, "\"");
	}
	function tokenize(value) {
		return normalize(value).replace(/[^a-z0-9+#./\s-]/g, " ").split(/\s+/).filter((t) => t.length > 1);
	}
	var STOPWORDS = new Set("a an and are as at be been being but by can could do does for from had has have he her his i if in into is it its job just like may more most must my no not of on one or our out over own said she should so some such than that the their them then there these they this those to too up us very was we were what when where which while who why will with would you your".split(" "));
	function keywordsFromText(text, limit = 40) {
		const counts = /* @__PURE__ */ new Map();
		for (const token of tokenize(text)) {
			if (token.length < 3 || STOPWORDS.has(token)) continue;
			counts.set(token, (counts.get(token) ?? 0) + 1);
		}
		return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([word]) => word);
	}
	function includesPhrase(haystack, phrase) {
		const h = ` ${normalize(haystack).replace(/[^a-z0-9+#./\s-]/g, " ").replace(/\s+/g, " ")} `;
		const p = ` ${normalize(phrase).replace(/[^a-z0-9+#./\s-]/g, " ").replace(/\s+/g, " ")} `;
		return h.includes(p);
	}
	function unique(items) {
		return [...new Set(items)];
	}
	function parseDate(value) {
		if (!value) return void 0;
		const date = new Date(value);
		return Number.isNaN(date.getTime()) ? void 0 : date;
	}
	function daysAgo(value) {
		const date = parseDate(value);
		if (!date) return void 0;
		return Math.max(0, Math.floor((Date.now() - date.getTime()) / 864e5));
	}
	function sentenceAround(text, index) {
		const start = Math.max(0, text.lastIndexOf(".", index) + 1);
		const end = text.indexOf(".", index);
		return text.slice(start, end === -1 ? Math.min(text.length, index + 160) : end + 1).trim().replace(/\s+/g, " ");
	}
	// src/lib/verifiedEmployerLinks.ts
	/** Text used only for conservative identity comparisons: lowercase, ASCII letters/digits, single spaces. */
	function normWords(value) {
		return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
	}
	function compact$1(value) {
		return normWords(value).replace(/\s+/g, "");
	}
	var GENERIC_SLUGS = /* @__PURE__ */ new Set([
		"jobs",
		"job",
		"careers",
		"career",
		"apply",
		"board",
		"boards",
		"www",
		"en",
		"us",
		"uk"
	]);
	/**
	* Canonical direct ATS hosts only. Branded wrappers such as veriff.com cannot be verified from
	* arbitrary description HTML without loading the page, so they stay in the exact registry above.
	*/
	function canonicalAtsSite(url) {
		const host = url.hostname.toLowerCase();
		const path = url.pathname.replace(/\/$/, "");
		if (!(url.protocol === "https:" && !url.username && !url.password && !url.port && !url.search && !url.hash)) return void 0;
		if (/^(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io$/.test(host) && /^\/[\w.-]+\/jobs\/\d+$/.test(path)) return "greenhouse";
		if (/^jobs(?:\.eu)?\.lever\.co$/.test(host) && /^\/[\w.-]+\/[\w-]+(?:\/apply)?$/.test(path)) return "lever";
		if (host === "jobs.ashbyhq.com" && /^\/[\w.-]+\/[\w-]+(?:\/application)?$/.test(path)) return "ashby";
	}
	/**
	* A candidate URL is attributable to this employer only when the first path segment is the
	* employer's exact normalized slug on the canonical ATS host. Prefix/suffix matches are rejected:
	* "Meta" must never claim "metabase", nor "Code" claim "codepath". Generic slugs (`jobs`, `careers`,
	* `apply`) are rejected as well.
	*/
	function slugMatchesCompany(url, company) {
		let slug;
		try {
			slug = decodeURIComponent(url.pathname.split("/").filter(Boolean)[0] ?? "").toLowerCase();
		} catch {
			return false;
		}
		const slugKey = compact$1(slug);
		const companyKey = compact$1(company);
		if (!slugKey || !companyKey || slugKey.length < 3 || GENERIC_SLUGS.has(slugKey)) return false;
		return slugKey === companyKey;
	}
	var genericTenant = /^(?:jobs?|careers?|apply|boards?|www|en|us|unknown(?:company)?|company|linkedin|remote|confidential)$/;
	function uxTeamtailorIdentity(item) {
		if (item.source !== "UX Jobs" || !item.company || !publicBoardPage(item)) return;
		const host = teamtailorHost(compact$1(item.company));
		const match = /^(?:scheduled:)?UXJobs:([a-z0-9.-]+):([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.exec(item.id ?? "");
		if (match && host && match[1] === host) return {
			host,
			guid: match[2]
		};
	}
	/** Check the identity again at import. A board URL, referral or a login URL
	* never becomes an employer form just because its host is familiar. */
	function canonicalEmployerForm(item, raw) {
		if (typeof item.company !== "string" || typeof raw !== "string" || raw.length > 1024 || !/^https:\/\//.test(raw) || /[\s\\%]/.test(raw.split("?")[0])) return;
		const company = compact$1(item.company);
		if (company.length < 3 || genericTenant.test(company)) return;
		try {
			const target = new URL(raw);
			if (target.href !== raw || target.username || target.password || target.port || target.hash && target.hash !== "#apply" && target.hash !== "#app") return;
			for (const [key, val] of target.searchParams) if (!/^(?:utm_(?:source|medium|campaign|content|term)|gh_src|source|ref|lever-source)$/i.test(key) || !/^[\w .-]{0,100}$/.test(val)) return;
			target.search = "";
			target.hash = "";
			const parts = target.pathname.split("/").filter(Boolean);
			const ux = (item.id?.replace(/^scheduled:/, ""))?.match(/^UXJobs:([\w.-]+):([\w-]+)$/i);
			const owner = target.hostname.split(".")[0];
			const site = canonicalAtsSite(target);
			if (site && slugMatchesCompany(target, item.company)) {
				const jobId = parts[site === "greenhouse" ? 2 : 1];
				if (site !== "greenhouse" && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(jobId)) return;
				if (ux && ux[2] !== jobId) return;
				return target.href;
			}
			if (posting(target.href)?.site === "bamboohr" && compact$1(owner) === company && (!ux || compact$1(ux[1]) === company && ux[2] === parts[1])) return target.href;
			const portal = applicationPortalKey(target.href);
			if (!portal) return;
			if (target.hostname.endsWith(".applytojob.com") && compact$1(owner) === company && compact$1(parts[2]) === compact$1(item.title ?? "") && (!ux || compact$1(ux[1]) === company && ux[2] === parts[1])) return target.href;
			const tenant = target.hostname.endsWith(".teamtailor.com") ? owner : company;
			if (compact$1(tenant) === company && teamtailorHost(tenant) === target.hostname) {
				const match = /^\/jobs\/([1-9]\d{4,12})-([a-z0-9-]+)(?:\/applications\/new)?$/.exec(target.pathname);
				if (!match || !item.title || compact$1(match[2]) !== compact$1(item.title)) return;
				if (item.source === "UX Jobs" || ux) {
					if (!(ux?.[1] === target.hostname && ux[2] === match[1]) && uxTeamtailorIdentity(item)?.host !== target.hostname) return;
				}
				return target.origin + "/jobs/" + match[1] + "-" + match[2] + "/applications/new";
			}
			if (target.hostname === "jobs.dou.ua") {
				const slug = parts[1].split("-");
				if (item.source === "UX Jobs" && ux?.[1] === "dou" && ux[2] === parts[3] && (compact$1(parts[1]) === company || company.length >= 5 && slug[0] === company && slug[1] === "ua")) return "https://" + portal + "/";
				return;
			}
			if (target.hostname.endsWith(".recruitee.com")) {
				if (compact$1(owner) !== company || !item.title || !compact$1(item.title) || compact$1(parts[1]) !== compact$1(item.title)) return;
				return "https://" + portal + "/c/new";
			}
			if (target.hostname === "apply.workable.com" && slugMatchesCompany(target, item.company) && (!ux || ux[2] === parts[2])) return target.href;
			if (target.hostname === "jobs.smartrecruiters.com" && slugMatchesCompany(target, item.company) && (!ux || ux[2] === parts[1].split("-")[0])) return target.href;
		} catch {
			return;
		}
	}
	/** Limit listing reads to fixed public hosts and known single-opening paths.
	* Never request a URL from a description, email or redirected Apply link. */
	function publicBoardPage(item) {
		if (!item.url || !item.id || !item.source) return;
		try {
			const url = new URL(item.url);
			if (url.protocol !== "https:" || url.username || url.password || url.port || url.href !== item.url || url.hash || [...url.searchParams.keys()].some((k) => !/^utm_(source|medium|campaign)$/.test(k))) return;
			const { hostname: host, pathname: path } = url;
			const id = item.id.replace(/^scheduled:/, "");
			const linkedIn = /^\/jobs\/view\/(\d{6,16})\/?$/.exec(path);
			if (host === "www.linkedin.com" && item.source === "LinkedIn alert" && !url.search && linkedIn && id === "linkedin:" + linkedIn[1] && (!item.externalId || item.externalId === linkedIn[1] || item.externalId === id)) return url.origin + path;
			if (host === "jobs.uxjobs.io" && item.source === "UX Jobs" && /^UXJobs:[\w.-]+:[\w-]+$/.test(id) && (!item.externalId || item.externalId === id.slice(7) || item.externalId === id) && posting(item.url)?.site === "uxjobs") return url.origin + path;
			if (host === "himalayas.app" && item.source === "Himalayas" && id === "himalayas:" + url.origin + path && posting(item.url)?.site === "himalayas") return url.origin + path;
			const jobicy = /^\/jobs\/(\d+)-[a-z0-9-]+\/?$/.exec(path);
			if (host === "jobicy.com" && jobicy && item.source === "Jobicy" && id === "jobicy:" + jobicy[1]) return url.origin + path;
			if (host === "weworkremotely.com" && item.source === "We Work Remotely" && posting(item.url)?.site === "wwr") return url.origin + path;
			if (host === "remotive.com" && /^\/remote-jobs\/[\w-]+\/[\w-]+-\d+\/?$/.test(path) || host === "remoteok.com" && /^\/remote-jobs\/[\w-]+-\d+\/?$/.test(path) || host === "dynamitejobs.com" && /^\/company\/[\w-]+\/remote-jobs\/[\w-]+\/?$/.test(path) || host === "www.workingnomads.com" && /^\/jobs\/[\w-]+\/?$/.test(path)) return url.origin + path;
		} catch {
			return;
		}
	}
	function scheduledEmployerUrl(item) {
		if (!item.company || typeof item.applyUrl !== "string") return;
		if (item.source !== "LinkedIn alert") {
			if (!item.id || !item.title?.trim() || !item.source || !item.url || item.id.startsWith("linkedin:")) return;
			if ([
				"UX Jobs",
				"Himalayas",
				"Jobicy",
				"We Work Remotely"
			].includes(item.source) && !publicBoardPage(item)) return;
			try {
				const source = new URL(item.url);
				if (source.protocol !== "https:" || source.username || source.password || source.port || source.hostname === "www.linkedin.com" || source.hostname === "linkedin.com") return;
			} catch {
				return;
			}
			const form = canonicalEmployerForm(item, item.applyUrl);
			return form && item.applyUrl === form ? form : void 0;
		}
		const id = /^https:\/\/www\.linkedin\.com\/jobs\/view\/(\d{6,16})\/?$/.exec(item.url ?? "")?.[1];
		if (!id || item.id !== "linkedin:" + id) return;
		try {
			const target = new URL(item.applyUrl);
			const site = canonicalAtsSite(target);
			if (!site) {
				const form = item.title && canonicalEmployerForm(item, item.applyUrl);
				if (form && form === item.applyUrl && publicBoardPage(item) && (applicationPortalKey(form) || posting(form)?.site === "bamboohr")) return form;
				return;
			}
			if (target.href !== item.applyUrl || !slugMatchesCompany(target, item.company)) return;
			if (site === "ashby" && !/\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?:\/application)?$/i.test(target.pathname)) return;
			return target.href;
		} catch {
			return;
		}
	}
	// src/lib/jobLinks.ts
	/** Accept only real public HTTPS listing URLs; reject search pages, paywalls and malformed links. */
	function safeListingUrl(value) {
		if (!value) return void 0;
		try {
			const url = new URL(value);
			if (url.protocol !== "https:" || url.username || url.password) return void 0;
			if (url.hostname.toLowerCase() === "gmphub.github.io" && url.pathname.startsWith("/jobpilot/apply/")) {
				let scheduled = url.pathname.slice(16);
				try {
					scheduled = decodeURIComponent(scheduled);
				} catch {
					return;
				}
				const match = /^scheduled:[^:]+:(https:\/\/.+)$/i.exec(scheduled);
				if (!match) return void 0;
				return safeListingUrl(match[1]);
			}
			const host = url.hostname.toLowerCase();
			if (/(^|\.)remoteok\.com$/.test(host)) return void 0;
			if (host === "gmphub.github.io" && /^\/jobpilot(?:\/|$)/i.test(url.pathname)) return void 0;
			if (!host.includes(".") || host === "localhost") return void 0;
			if (/\/(?:premium|subscribe|subscription|pricing|checkout)(?:\/|$)/i.test(url.pathname)) return void 0;
			if (url.searchParams.has("skip_url") || url.searchParams.has("paywall")) return void 0;
			if (/^(?:my\.)?greenhouse\.io$/i.test(host) && /\/jobs\/search(?:\/|$)/i.test(url.pathname)) return void 0;
			return url.href;
		} catch {
			return;
		}
	}
	/** A safe external link (including a portfolio or historic receipt) need not
	* be an individual opening. Only apply this gate to incoming vacancies. */
	function vacancyListingUrl(value) {
		const link = safeListingUrl(value);
		if (!link) return;
		const url = new URL(link);
		if (/\/(?:sign-?up|sign-?in|log-?in|register|search)\/?$/i.test(url.pathname)) return;
		if (/^\/(?:careers?|jobs|positions|openings|vacancies)?\/?$/i.test(url.pathname)) {
			if (![...url.searchParams].some(([name, id]) => /^(?:id|job|job_?id|gh_jid|req_?id|position|position_?id|posting_?id|vacancy_?id|opportunity_?id)$/i.test(name) && id.trim()) && !/^#\/?(?:jobs?|positions?|openings?)\/[\w-]+/i.test(url.hash)) return;
		}
		return link;
	}
	// src/lib/constants.ts
	var TARGET_TITLE_PATTERNS = [
		"learning experience designer",
		"learning experience design",
		"learning designer",
		"learning design",
		"instructional designer",
		"instructional design",
		"senior instructional designer",
		"e-learning designer",
		"elearning designer",
		"digital learning designer",
		"curriculum designer",
		"learning architect",
		"learning experience architect",
		"lx designer",
		"lxd designer",
		"head of learning",
		"director of learning",
		"id designer",
		"learning content designer",
		"learning content developer",
		"learning content development",
		"digital learning developer",
		"e-learning developer",
		"elearning developer",
		"digital learning specialist",
		"e-learning specialist",
		"elearning specialist",
		"l&d manager",
		"learning and development manager",
		"learning & development manager",
		"it training specialist",
		"ux designer",
		"ui designer",
		"user interface designer",
		"ux/ui designer",
		"product designer",
		"product design",
		"interaction designer",
		"user experience designer",
		"educational designer",
		"training designer",
		"learning solutions designer",
		"ux researcher",
		"ux research",
		"content designer",
		"service designer"
	];
	/**
	* Title phrases that sit outside the LXD/ID family even when a learning word
	* appears ("AI Training Specialist" is model training, "Golf Course Manager"
	* is not course design). Applied by the relevance gate in sources.ts.
	*/
	var RELEVANCE_TITLE_EXCLUSIONS = [
		"sales",
		"account executive",
		"nurse",
		"nursing",
		"clinical",
		"warehouse",
		"driver",
		"golf",
		"ai training",
		"ai trainer",
		"data annotation",
		"model evaluation",
		"model training",
		"internship",
		"trainee",
		"apprentice"
	];
	/** Strong LXD/ID phrases that outrank an exclusion word ("Learning Experience Designer, Sales"). */
	var RELEVANCE_CORE_TITLE_PATTERNS = [
		"instructional design",
		"learning experience",
		"learning designer",
		"learning design",
		"curriculum design",
		"e-learning",
		"elearning",
		"learning architect",
		"learning content",
		"learning solutions",
		"training design",
		"ux design",
		"ux designer",
		"ux/ui designer",
		"ui designer",
		"user experience design",
		"product design",
		"product designer",
		"ux research",
		"ux researcher",
		"user experience researcher",
		"interaction design",
		"interaction designer",
		"content design",
		"content designer",
		"service design",
		"service designer"
	];
	var COMPETENCY_TAXONOMY = [
		{
			label: "Instructional design",
			terms: [
				"instructional design",
				"instructional designer",
				"id methodology"
			],
			group: "Method"
		},
		{
			label: "Learning experience design",
			terms: [
				"learning experience design",
				"learning experience",
				"lxd",
				"learner experience"
			],
			group: "Method"
		},
		{
			label: "ADDIE",
			terms: ["addie"],
			group: "Method"
		},
		{
			label: "SAM",
			terms: [
				"sam model",
				"successive approximation",
				"sam "
			],
			group: "Method"
		},
		{
			label: "Adult learning",
			terms: [
				"adult learning",
				"andragogy",
				"adult learners"
			],
			group: "Method"
		},
		{
			label: "Universal Design for Learning",
			terms: ["universal design for learning", "udl"],
			group: "Method"
		},
		{
			label: "Bloom taxonomy",
			terms: [
				"bloom",
				"learning objectives",
				"learning outcomes"
			],
			group: "Method"
		},
		{
			label: "Kirkpatrick",
			terms: [
				"kirkpatrick",
				"training evaluation",
				"learning evaluation"
			],
			group: "Method"
		},
		{
			label: "Needs analysis",
			terms: [
				"needs analysis",
				"training needs",
				"gap analysis"
			],
			group: "Method"
		},
		{
			label: "Curriculum design",
			terms: [
				"curriculum",
				"course design",
				"program design"
			],
			group: "Method"
		},
		{
			label: "Microlearning",
			terms: [
				"microlearning",
				"micro-learning",
				"bite-sized"
			],
			group: "Method"
		},
		{
			label: "Gamification",
			terms: [
				"gamification",
				"game-based",
				"serious game"
			],
			group: "Method"
		},
		{
			label: "Assessment design",
			terms: [
				"assessment",
				"rubric",
				"quiz",
				"certification exam"
			],
			group: "Method"
		},
		{
			label: "Articulate Storyline",
			terms: [
				"articulate storyline",
				"storyline 360",
				"articulate 360"
			],
			group: "Authoring"
		},
		{
			label: "Articulate Rise",
			terms: ["articulate rise", "rise 360"],
			group: "Authoring"
		},
		{
			label: "Adobe Captivate",
			terms: ["captivate"],
			group: "Authoring"
		},
		{
			label: "Camtasia",
			terms: ["camtasia"],
			group: "Authoring"
		},
		{
			label: "H5P",
			terms: ["h5p"],
			group: "Authoring"
		},
		{
			label: "Vyond",
			terms: ["vyond", "goanimate"],
			group: "Authoring"
		},
		{
			label: "Genially",
			terms: ["genially"],
			group: "Authoring"
		},
		{
			label: "SCORM",
			terms: ["scorm"],
			group: "Standards"
		},
		{
			label: "xAPI / Tin Can",
			terms: ["xapi", "tin can"],
			group: "Standards"
		},
		{
			label: "LMS",
			terms: [
				"lms",
				"learning management system",
				"learning platform"
			],
			group: "Platforms"
		},
		{
			label: "Moodle",
			terms: ["moodle"],
			group: "Platforms"
		},
		{
			label: "Canvas LMS",
			terms: ["canvas lms", "instructure"],
			group: "Platforms"
		},
		{
			label: "Docebo",
			terms: ["docebo"],
			group: "Platforms"
		},
		{
			label: "LearnDash",
			terms: ["learndash"],
			group: "Platforms"
		},
		{
			label: "Teachable",
			terms: ["teachable"],
			group: "Platforms"
		},
		{
			label: "Thinkific",
			terms: ["thinkific"],
			group: "Platforms"
		},
		{
			label: "Figma",
			terms: ["figma"],
			group: "Design"
		},
		{
			label: "Adobe XD",
			terms: ["adobe xd", " xd "],
			group: "Design"
		},
		{
			label: "Adobe Creative Suite",
			terms: [
				"photoshop",
				"illustrator",
				"indesign",
				"after effects",
				"premiere"
			],
			group: "Design"
		},
		{
			label: "Information design",
			terms: [
				"information design",
				"information architecture",
				"visual communication"
			],
			group: "Design"
		},
		{
			label: "UX / usability",
			terms: [
				"ux",
				"usability",
				"user experience",
				"user-centred",
				"user-centered"
			],
			group: "Design"
		},
		{
			label: "Accessibility",
			terms: [
				"accessibility",
				"wcag",
				"section 508",
				"a11y",
				"ada compliance"
			],
			group: "Design"
		},
		{
			label: "Video production",
			terms: [
				"video production",
				"video editing",
				"motion graphics",
				"screen recording"
			],
			group: "Media"
		},
		{
			label: "AI-assisted learning",
			terms: [
				"ai",
				"artificial intelligence",
				"generative ai",
				"chatgpt",
				"llm"
			],
			group: "Modern"
		},
		{
			label: "Learning analytics",
			terms: [
				"learning analytics",
				"data analysis",
				"reporting",
				"dashboards"
			],
			group: "Modern"
		},
		{
			label: "Stakeholder management",
			terms: [
				"stakeholder",
				"sme",
				"subject matter expert",
				"cross-functional"
			],
			group: "Delivery"
		},
		{
			label: "Project management",
			terms: [
				"project management",
				"project plan",
				"agile",
				"scrum",
				"kanban",
				"jira"
			],
			group: "Delivery"
		},
		{
			label: "Localisation",
			terms: [
				"localisation",
				"localization",
				"translation",
				"multilingual"
			],
			group: "Delivery"
		},
		{
			label: "Facilitation",
			terms: [
				"facilitation",
				"workshop",
				"train the trainer",
				"coaching"
			],
			group: "Delivery"
		},
		{
			label: "Onboarding",
			terms: ["onboarding", "induction"],
			group: "Delivery"
		},
		{
			label: "Customer education",
			terms: [
				"customer education",
				"customer academy",
				"partner enablement"
			],
			group: "Delivery"
		},
		{
			label: "Compliance training",
			terms: [
				"compliance training",
				"regulatory training",
				"mandatory training"
			],
			group: "Delivery"
		}
	];
	var REMOTE_RESTRICTION_SIGNALS = [
		{
			pattern: "us only",
			scope: "country",
			label: "US only"
		},
		{
			pattern: "usa only",
			scope: "country",
			label: "USA only"
		},
		{
			pattern: "united states only",
			scope: "country",
			label: "United States only"
		},
		{
			pattern: "remote (usa)",
			scope: "country",
			label: "Remote (USA)"
		},
		{
			pattern: "remote (us)",
			scope: "country",
			label: "Remote (US)"
		},
		{
			pattern: "remote - usa",
			scope: "country",
			label: "Remote - USA"
		},
		{
			pattern: "remote - us",
			scope: "country",
			label: "Remote - US"
		},
		{
			pattern: "remote, usa",
			scope: "country",
			label: "Remote, USA"
		},
		{
			pattern: "remote, us",
			scope: "country",
			label: "Remote, US"
		},
		{
			pattern: "us remote",
			scope: "country",
			label: "US Remote"
		},
		{
			pattern: "usa remote",
			scope: "country",
			label: "USA Remote"
		},
		{
			pattern: "remote in usa",
			scope: "country",
			label: "Remote in USA"
		},
		{
			pattern: "remote in us",
			scope: "country",
			label: "Remote in US"
		},
		{
			pattern: "must be located in the us",
			scope: "country",
			label: "Must be located in the US"
		},
		{
			pattern: "must reside in the us",
			scope: "country",
			label: "Must reside in the US"
		},
		{
			pattern: "authorized to work in the us",
			scope: "country",
			label: "US work authorization required"
		},
		{
			pattern: "authorised to work in the us",
			scope: "country",
			label: "US work authorisation required"
		},
		{
			pattern: "eligible to work in the us",
			scope: "country",
			label: "US work eligibility required"
		},
		{
			pattern: "right to work in the uk",
			scope: "country",
			label: "UK right to work required"
		},
		{
			pattern: "must be based in the uk",
			scope: "country",
			label: "Must be based in the UK"
		},
		{
			pattern: "must be based in canada",
			scope: "country",
			label: "Must be based in Canada"
		},
		{
			pattern: "canada only",
			scope: "country",
			label: "Canada only"
		},
		{
			pattern: "must be based in australia",
			scope: "country",
			label: "Must be based in Australia"
		},
		{
			pattern: "emea only",
			scope: "region",
			label: "EMEA only"
		},
		{
			pattern: "eu only",
			scope: "region",
			label: "EU only"
		},
		{
			pattern: "europe only",
			scope: "region",
			label: "Europe only"
		},
		{
			pattern: "european union",
			scope: "region",
			label: "European Union"
		},
		{
			pattern: "must be based in europe",
			scope: "region",
			label: "Must be based in Europe"
		},
		{
			pattern: "us time zones",
			scope: "region",
			label: "US time zones required"
		},
		{
			pattern: "pst",
			scope: "region",
			label: "Pacific time overlap"
		},
		{
			pattern: "est ",
			scope: "region",
			label: "Eastern time overlap"
		},
		{
			pattern: "cst ",
			scope: "region",
			label: "Central time overlap"
		},
		{
			pattern: "hybrid",
			scope: "onsite",
			label: "Hybrid"
		},
		{
			pattern: "on-site",
			scope: "onsite",
			label: "On-site"
		},
		{
			pattern: "onsite",
			scope: "onsite",
			label: "Onsite"
		},
		{
			pattern: "on site",
			scope: "onsite",
			label: "On site"
		},
		{
			pattern: "in office",
			scope: "onsite",
			label: "In office"
		},
		{
			pattern: "in the office",
			scope: "onsite",
			label: "In the office"
		},
		{
			pattern: "office-based",
			scope: "onsite",
			label: "Office-based"
		},
		{
			pattern: "office based",
			scope: "onsite",
			label: "Office based"
		},
		{
			pattern: "in-person",
			scope: "onsite",
			label: "In person"
		},
		{
			pattern: "in person",
			scope: "onsite",
			label: "In person"
		}
	];
	// src/lib/scoring.ts
	var JOB_BOILERPLATE = new Set("team teams role roles work working company companies candidate candidates job jobs apply application applications experience years year people help helping join looking look including include includes plus etc via per across within using use used new well also strong excellent good great ability able want wants need needs must required requirements responsibilities preferred qualifications benefits salary remote fully".split(" "));
	function evidenceFrom(text, location, pattern, fallback) {
		const needle = normalize(pattern);
		for (const source of [stripHtml(text || ""), location]) {
			const index = normalize(source).indexOf(needle);
			if (index >= 0) return plainEvidence(sentenceAround(source, index)) || fallback;
		}
		return fallback;
	}
	var WORLDWIDE_LOCATION = /^(?:world-?wide|global|anywhere(?: in the world)?|any location|work from anywhere|remote \(global\))$/i;
	var WORLDWIDE_HINT = /\b(?:remote[ ,·–-]{1,20}world-?wide|world-?wide[ ,·–-]{1,20}remote|(?:work|remote) from anywhere(?!\s+(?:in|within|across|outside|except|excluding)\b)|anywhere in the world|remote globally|globally remote|global remote|location[- ]independent|no location requirement|open to (?:candidates|applicants) worldwide)\b/i;
	var LIMITED_REMOTE_LOCATION = /\b(?:(?:(?:work|remote) from anywhere|remote) (?:in|within|across)|(?:can|may) only be (?:performed|done) (?:in|from|within)|(?:only open to|open only to|open to) (?:candidates|applicants) (?:in|from|based in)) (?:the )?(?:united states|usa|us(?!\s+time)|canada|uk|united kingdom|france|germany|spain|india|ireland|australia|netherlands|brazil)\b/i;
	var ITALY_EXCLUSION = new RegExp([
		"(?:unable|not able|cannot|can't|can not|do not|don't|will not|won't|not)\\s+(?:to\\s+)?(?:consider|accept|hire|hiring|employ|engage)\\b(?:(?!outside|unless|only|aren't|are not)[^.;\\n]){0,140}?\\b(?:italy|italia)\\b",
		"\\b(?:excluding|except|excepting|other than|not including)\\b[^.;\\n]{0,80}?\\b(?:italy|italia)\\b",
		"\\b(?:italy|italia)\\b[^.;\\n]{0,30}\\b(?:excluded|not eligible|ineligible|not supported|not available)\\b",
		"\\bnot\\s+(?:open|available|eligible)\\s+(?:to|for|in)\\b[^.;\\n]{0,80}?\\b(?:italy|italia)\\b"
	].join("|"), "i");
	/** The sentence in which a posting excludes Italy, or undefined when it does not. */
	function italyExclusionEvidence(...parts) {
		const original = parts.map((part) => stripHtml(part ?? "")).join("\n");
		const match = ITALY_EXCLUSION.exec(normalize(original));
		if (!match) return void 0;
		return plainEvidence(sentenceAround(original, Math.min(match.index, Math.max(0, original.length - 1)))) || "The posting excludes Italy.";
	}
	function detectRemoteScope(text, location = "") {
		const haystack = normalize(`${location}\n${text}`);
		const italyExclusion = italyExclusionEvidence(location, text);
		if (italyExclusion) return {
			scope: "country",
			evidence: italyExclusion
		};
		const restrictions = REMOTE_RESTRICTION_SIGNALS.filter((signal) => {
			const pattern = normalize(signal.pattern);
			return pattern.length <= 4 ? new RegExp(`\\b${pattern}\\b`).test(haystack) : haystack.includes(pattern);
		});
		const restriction = restrictions.find((signal) => signal.scope === "onsite") ?? restrictions.find((signal) => signal.scope === "country") ?? restrictions[0];
		if (restriction) return {
			scope: restriction.scope,
			evidence: evidenceFrom(text, location, restriction.pattern, restriction.label)
		};
		const limited = LIMITED_REMOTE_LOCATION.exec(haystack);
		if (limited && !EUROPE_HINT.test(haystack.slice(limited.index + limited[0].length).split(/[.!?\n]/, 1)[0])) return {
			scope: "country",
			evidence: evidenceFrom(text, location, limited[0], limited[0])
		};
		const worldwide = WORLDWIDE_LOCATION.test(String(location ?? "").trim()) ? location : WORLDWIDE_HINT.exec(haystack)?.[0];
		if (worldwide) return {
			scope: "worldwide",
			evidence: evidenceFrom(text, location, worldwide, worldwide)
		};
		if (!EUROPE_HINT.test(haystack) && hasNonEuropeLocation(location)) return {
			scope: "country",
			evidence: `Location outside Europe: ${location}.`
		};
		if (/\b(?:remote|distributed team|distributed workforce|work from home)\b/.test(haystack)) return {
			scope: "unknown",
			evidence: "Marked remote, but the eligible locations are not stated."
		};
		if (hasPositiveOnsiteEvidence(haystack)) return {
			scope: "onsite",
			evidence: "Location-bound role."
		};
		return {
			scope: "unknown",
			evidence: "No explicit remote statement found."
		};
	}
	var LOCK_COUNTRIES = "us|usa|u\\.s\\.|united states|canada|uk|united kingdom|india|australia";
	var APPLICANT_COUNTRY_RESTRICTION = new RegExp([
		"\\b(?:applicants?|candidates?|employees?|contractors?|team members?)\\b[^.!?\\n]{0,220}\\b(?:must|need to|required to|are required to|should)\\b[^.!?\\n]{0,160}\\b(?:be based|reside|live|be located|be resident|be authorized|be authorised|have the right to work)\\b[^.!?\\n]{0,100}\\b(?:" + LOCK_COUNTRIES + ")\\b",
		"\\b(?:must|need to|required to|are required to)\\s+(?:be based|reside|live|be located|be resident|be authorized|be authorised|have the right to work)\\s+(?:in|within)\\s+(?:the\\s+)?(?:" + LOCK_COUNTRIES + ")\\b",
		"\\b(?:only\\s+)?(?:applicants?|candidates?|residents?)\\s+(?:from|based in|located in|residing in)\\s+(?:the\\s+)?(?:" + LOCK_COUNTRIES + ")\\b",
		"\\b(?:" + LOCK_COUNTRIES + ")\\s*[- ]only\\s+(?:applicants?|candidates?|residents?)\\b",
		"\\b(?:authorized|authorised)\\s+to\\s+work\\s+in\\s+(?:the\\s+)?(?:" + LOCK_COUNTRIES + ")\\b",
		"\\b(?:remote|position|role|job|opening|opportunity)\\b[^.!?\\n]{0,80}\\b(?:" + LOCK_COUNTRIES + ")\\s+only\\b",
		"\\bremote\\s*(?:[-,(]\\s*)?(?:the\\s+)?(?:us(?!\\s+time)|usa|u\\.s\\.|united states|canada|uk|united kingdom|india|australia)\\b",
		"\\b(?:us(?!\\s+time)|usa|u\\.s\\.|united states|canada|uk|united kingdom|india|australia)\\s*[-)]?\\s*remote\\b",
		"\\bremote\\s+(?:in|within|across|anywhere in)\\s+(?:the\\s+)?(?:us(?!\\s+time)|usa|u\\.s\\.|united states|canada|uk|united kingdom|india|australia)\\b",
		"\\b(?:" + LOCK_COUNTRIES + ")\\s+only\\b",
		"\\bmust\\s+be\\s+located\\s+in\\s+(?:the\\s+)?(?:country|same country)\\b"
	].join("|"), "i");
	var EUROPE_HINT = /europe|european|emea|european union|\bitaly\b|\bitalia\b|\beu\b/i;
	var REMOTE_HINT = /remote|work from home|distributed|anywhere|global|worldwide|international/i;
	var ONSITE_HINT = /\b(hybrid|on-?site|on site|in office|in the office|office based|office-based|in-?person)\b/i;
	var NEGATED_ONSITE_HINT = /\b(?:no|not|without|never|does not require|doesn't require|not required to (?:be|work)|not expected to be)\s+(?:(?:any|regular|mandatory|weekly|daily)\s+)*(?:hybrid|on[\s-]?site|in[\s-]?office|in the office|office attendance|office presence|in[\s-]?person)\b/gi;
	function hasPositiveOnsiteEvidence(value) {
		return ONSITE_HINT.test(String(value || "").replace(NEGATED_ONSITE_HINT, " "));
	}
	var EUROPE_REMOTE_ELIGIBILITY_HINT = /(?:remote|work from home|distributed|anywhere).{0,60}(?:europe|emea|european union)|(?:europe|emea|european union).{0,60}(?:remote|work from home|distributed|anywhere)|europe[- ]wide/i;
	var EUROPE_APPLICANT_HINT = /(?:applicants?|candidates?)\b[^.!?\n]{0,100}\b(?:europe|emea|european union)\b|\b(?:europe|emea|european union)\b[^.!?\n]{0,100}\b(?:applicants?|candidates?)\b/i;
	var NON_EUROPE_COUNTRY_LOCATION = new RegExp(`\\b(${[
		"united states",
		"usa",
		"u\\.s\\.a?\\.?",
		"canada",
		"india",
		"australia",
		"united kingdom",
		"uk",
		"new zealand",
		"singapore",
		"japan",
		"south korea",
		"korea",
		"china",
		"hong kong",
		"taiwan",
		"philippines",
		"indonesia",
		"malaysia",
		"thailand",
		"vietnam",
		"pakistan",
		"bangladesh",
		"brazil",
		"mexico",
		"argentina",
		"chile",
		"colombia",
		"peru",
		"uruguay",
		"israel",
		"south africa",
		"kenya",
		"nigeria",
		"egypt",
		"united arab emirates",
		"uae",
		"saudi arabia",
		"qatar"
	].join("|")})\\b`, "i");
	var US_ABBREVIATION_LOCATION = /(^|[\s,(-])u\.?s\.?(?!\s+time)($|[\s,)-])/i;
	function hiringEvidence(value) {
		if (!value || value === "No explicit remote statement found.") return "";
		if (/no explicit remote geography|does not (?:confirm|establish)[^.]*\bremote\b|remote status is not confirmed/i.test(value)) return "";
		return value.replace(/does not state whether Italy is eligible/gi, "does not list eligible countries");
	}
	var hasNonEuropeLocation = (location) => {
		const value = normalize(location);
		return NON_EUROPE_COUNTRY_LOCATION.test(value) || US_ABBREVIATION_LOCATION.test(value);
	};
	function countryLimitReason(matched) {
		if (/us\b|usa|u\.s\.|united states/.test(matched)) return "country-limited: US only";
		if (/canada/.test(matched)) return "country-limited: Canada only";
		if (/uk\b|united kingdom/.test(matched)) return "country-limited: UK only";
		if (/india/.test(matched)) return "country-limited: India only";
		if (/australia/.test(matched)) return "country-limited: Australia only";
		return "country-limited: one country only";
	}
	/**
	* The same decision `isItalyEligibleRemote` makes, but explainable: every branch
	* returns the verdict AND the reason, so the UI can tell the owner why a job was
	* hidden instead of silently dropping it (LinkedIn alerts arrive with no posting
	* text, so the textual hints below are often all the evidence there is).
	*/
	function italyRemoteEligibility(job) {
		const locationText = [
			job.title,
			job.location,
			job.description
		].join(" ").replace(/\bU\.S\.(?:A\.)?/gi, "United States");
		if (italyExclusionEvidence(job.title, job.location, job.description, job.remoteEvidence)) return {
			eligible: false,
			reason: "excludes Italy"
		};
		if (job.remoteScope === "onsite") return {
			eligible: false,
			reason: "onsite"
		};
		if (job.remoteScope === "country") return {
			eligible: false,
			reason: "country-limited: one country only"
		};
		const evidence = hiringEvidence(job.remoteEvidence);
		const text = normalize(`${job.title ?? ""}\n${job.location}\n${job.description}\n${evidence}`);
		if (hasPositiveOnsiteEvidence(text)) return {
			eligible: false,
			reason: "onsite"
		};
		const mixed = /\b(?:remote|must (?:currently )?(?:live|reside|be based|be located) in)\s+(?:(?:in|from|within|the|across|anywhere|or|and|united states|canada|usa|us|uk|united kingdom|france|germany|spain|europe|emea)\s+)*(italy|italia|europe|emea|eu|european union)\b/i.test(normalize(locationText).replace(/[,/]+/g, " "));
		const restriction = /\b(?:must (?:currently )?(?:live|reside|be based|be located)|authori[sz]ed to work|right to work|permission to work) in (?:the )?(?:united states|usa|us|canada|uk|united kingdom|germany|france|spain|india|ireland|australia|netherlands)\b/i.exec(locationText);
		const alsoEurope = /^[\s,/]+(?:(?:or|and|canada|uk|usa|germany|france)[\s,/]+)*(?:italy|italia|europe|eu|emea)\b/i;
		const hardLimit = restriction && !alsoEurope.test(locationText.slice(restriction.index + restriction[0].length));
		const countryLimit = LIMITED_REMOTE_LOCATION.exec(text) ?? APPLICANT_COUNTRY_RESTRICTION.exec(text);
		const limited = countryLimit && !alsoEurope.test(text.slice(countryLimit.index + countryLimit[0].length));
		if (hardLimit) return {
			eligible: false,
			reason: countryLimitReason(restriction[0].toLowerCase())
		};
		if (limited) return {
			eligible: false,
			reason: countryLimitReason(countryLimit[0])
		};
		if ([job.location, evidence].some((value) => WORLDWIDE_LOCATION.test((value ?? "").trim())) || WORLDWIDE_HINT.test(text) || /\bworldwide applicants are eligible\b/i.test(evidence)) return {
			eligible: true,
			reason: "ok: worldwide"
		};
		const geographicEvidence = normalize(`${job.title ?? ""}\n${job.location}\n${evidence}`);
		const explicitEuropeRemote = /\b(?:work from anywhere in (?:the )?(?:european union|europe|eu|emea|italy)|remote for italy only)\b/i.test(text) || mixed && REMOTE_HINT.test(text) || EUROPE_REMOTE_ELIGIBILITY_HINT.test(geographicEvidence) || EUROPE_HINT.test(geographicEvidence) && (REMOTE_HINT.test(geographicEvidence) || job.remoteScope === "region") || EUROPE_APPLICANT_HINT.test(text) && REMOTE_HINT.test(text);
		if (!explicitEuropeRemote && hasNonEuropeLocation(job.location ?? "")) return {
			eligible: false,
			reason: countryLimitReason(normalize(job.location ?? ""))
		};
		if (job.remoteScope === "region" || explicitEuropeRemote) return explicitEuropeRemote ? {
			eligible: true,
			reason: "ok: region covers Europe"
		} : {
			eligible: false,
			reason: "region-limited: Europe not confirmed"
		};
		if (job.remoteScope === "unknown" || job.remoteScope === "worldwide") return REMOTE_HINT.test(text) ? {
			eligible: false,
			reason: "unknown: remote geography not stated"
		} : {
			eligible: false,
			reason: "no remote evidence"
		};
		return REMOTE_HINT.test(text) ? {
			eligible: true,
			reason: "ok: remote signal"
		} : {
			eligible: false,
			reason: "no remote evidence"
		};
	}
	/** A title from a clearly unrelated family; learning boilerplate in the body must not rescue it. */
	function hasOffFamilyTitle(title) {
		const t = normalize(title);
		if (/(?:^|[^a-z])(?:intern|internship|trainee|apprentice)(?:$|[^a-z])/.test(t)) return true;
		if (/^(?:(?:senior|junior|lead|principal|staff|head of|director of) )*(?:sales|(?:customer |technical |client )?support|hospitality operations|revenue management)\b/.test(t)) return true;
		if (RELEVANCE_CORE_TITLE_PATTERNS.some((pattern) => includesPhrase(t, pattern))) return false;
		if (/\b(?:customer support|technical support|hospitality operations|revenue management)\b/.test(t)) return true;
		if (RELEVANCE_TITLE_EXCLUSIONS.some((pattern) => includesPhrase(t, pattern))) return true;
		return includesPhrase(t, "enablement") && !/(learning|education|curriculum|instructional|training)/.test(t);
	}
	function titleMatchScore(title, targetTitles) {
		const t = normalize(title);
		if (hasOffFamilyTitle(title)) return {
			value: .15,
			reason: "Title falls outside the LXD/ID target family."
		};
		const targets = unique([...targetTitles.map(normalize), ...TARGET_TITLE_PATTERNS]);
		const words = (value) => value.replace(/[^a-z0-9]+/g, " ").trim();
		const normalizedTitle = " " + words(t) + " ";
		if (targets.find((target) => target.length > 4 && words(target) && normalizedTitle.includes(" " + words(target) + " "))) return {
			value: 1,
			reason: `Title matches “${title}” to your target role.`
		};
		if (t.includes("learning") && t.includes("design")) return {
			value: .9,
			reason: "Title combines learning and design."
		};
		if (t.includes("instructional") || t.includes("curriculum")) return {
			value: .85,
			reason: "Title sits in the instructional/curriculum family."
		};
		if (t.includes("learning") || t.includes("education")) return {
			value: .45,
			reason: "Broad learning/education title without a direct LXD/ID role match."
		};
		if (/customer (support|success|service|care|experience)|client support|customer happiness|cliente|atendimento|suporte ao cliente|assistenza|servizio clienti|supporto clienti|customer-facing/.test(t)) return {
			value: .35,
			reason: "Customer-facing support role; transferable communication and service skills, not an LXD/ID role."
		};
		if (t.includes("design")) return {
			value: .45,
			reason: "Design title outside the learning specialism."
		};
		return {
			value: .2,
			reason: "Title does not obviously match your target roles."
		};
	}
	function profileText(profile) {
		return normalize([
			profile.summary,
			profile.headline,
			...profile.skills,
			...profile.tools,
			...profile.languages.map((language) => language.name),
			...profile.experiences.flatMap((experience) => [experience.role, ...experience.bullets])
		].join(" "));
	}
	function profileCompetencies(profile) {
		const haystack = profileText(profile);
		return COMPETENCY_TAXONOMY.filter((item) => item.terms.some((term) => haystack.includes(normalize(term)))).map((item) => item.label);
	}
	function jobCompetencies(text) {
		const haystack = normalize(text);
		return COMPETENCY_TAXONOMY.filter((item) => item.terms.some((term) => haystack.includes(normalize(term)))).map((item) => item.label);
	}
	function keywordMatch(text, profile) {
		const owned = new Set(profileCompetencies(profile));
		const required = jobCompetencies(text);
		const matched = required.filter((item) => owned.has(item));
		const missing = required.filter((item) => !owned.has(item));
		const profileWords = profileText(profile);
		const jdKeywords = keywordsFromText(text, 45).filter((word) => !JOB_BOILERPLATE.has(word) && word.length > 3);
		const tokenHits = jdKeywords.filter((word) => profileWords.includes(word));
		const tokenCoverage = jdKeywords.length ? tokenHits.length / jdKeywords.length : 0;
		const competencyCoverage = required.length ? matched.length / required.length : tokenCoverage;
		const directSkills = unique([...profile.skills, ...profile.tools]).filter((skill) => skill.length > 2 && includesPhrase(text, skill));
		const value = Math.min(1, .12 + competencyCoverage * .63 + tokenCoverage * .25);
		const reason = required.length ? `${matched.length} of ${required.length} recognised competencies are evidenced in your CV; ${Math.round(tokenCoverage * 100)}% of the posting's distinctive vocabulary appears in your profile${directSkills.length ? ` (${directSkills.length} direct skill matches)` : ""}.` : `No standard LXD/ID competencies were detected; ${Math.round(tokenCoverage * 100)}% of the posting's vocabulary appears in your profile.`;
		return {
			value,
			matched: unique([...matched, ...tokenHits]).slice(0, 24),
			missing: missing.slice(0, 16),
			reason
		};
	}
	function remoteScore(scope, settings) {
		switch (scope) {
			case "worldwide": return {
				value: 1,
				reason: "Open worldwide — you can apply from Italy."
			};
			case "region": return {
				value: .65,
				reason: "Region-limited; check that Italy is inside the eligible region."
			};
			case "country": return {
				value: .2,
				reason: "Country-locked; likely closed to candidates based in Italy."
			};
			case "onsite": return {
				value: 0,
				reason: "On-site or hybrid; not compatible with a fully remote search."
			};
			default: return {
				value: settings.remoteOnly ? .45 : .6,
				reason: "Remote status is unclear; verify before applying."
			};
		}
	}
	function timezoneFit(text) {
		const t = normalize(text);
		if (/(async|asynchronous|flexible hours|flexible working hours)/.test(t)) return {
			value: 1,
			reason: "Asynchronous or flexible hours — compatible with CET."
		};
		if (/(cet|cest|central european|european time|emea)/.test(t)) return {
			value: .95,
			reason: "Explicit CET/EMEA alignment."
		};
		if (/\b(pst|pacific time|est|eastern time|cst|central time|mst|mountain time)\b/.test(t)) return {
			value: .35,
			reason: "US time-zone overlap requested; expect late-afternoon or evening calls."
		};
		if (/\b(gmt|utc|bst)\b/.test(t)) return {
			value: .85,
			reason: "UK/UTC hours — a one-hour offset from Italy."
		};
		if (/(time zone|timezone|overlap)/.test(t)) return {
			value: .6,
			reason: "Some time-zone overlap is mentioned; confirm the hours."
		};
		return {
			value: .7,
			reason: "No time-zone requirement stated."
		};
	}
	function toEur(amount, currency) {
		const c = currency.toUpperCase();
		if (c.includes("USD") || c === "$") return amount * .92;
		if (c.includes("GBP") || c === "£") return amount * 1.17;
		return amount;
	}
	function salarySignal(salary, text) {
		const matches = [...`${salary ?? ""} ${text}`.matchAll(/([$€£])\s?(\d{2,3})(?:[.,](\d{3}))?(k)?/gi)];
		const values = [];
		for (const match of matches) {
			const symbol = match[1];
			const base = Number(`${match[2]}${match[3] ?? ""}`);
			const amount = match[4] ? base * 1e3 : base < 1e3 ? base * 1e3 : base;
			if (amount >= 15e3 && amount <= 4e5) values.push(toEur(amount, symbol));
		}
		if (!values.length) return {
			value: .5,
			reason: "No salary stated — ask early."
		};
		const midpoint = values.length > 1 ? (Math.min(...values) + Math.max(...values)) / 2 : values[0];
		return {
			value: midpoint >= 6e4 ? 1 : midpoint >= 45e3 ? .8 : midpoint >= 35e3 ? .55 : .3,
			reason: `Stated compensation centres around €${Math.round(midpoint / 1e3)}k.`
		};
	}
	function recencyScore(postedAt) {
		const days = daysAgo(postedAt);
		if (days === void 0) return {
			value: .5,
			reason: "Posting date unknown."
		};
		if (days <= 3) return {
			value: 1,
			reason: `Posted ${days === 0 ? "today" : `${days} day${days === 1 ? "" : "s"} ago`} — apply while fresh.`
		};
		if (days <= 7) return {
			value: .85,
			reason: `Posted ${days} days ago.`
		};
		if (days <= 14) return {
			value: .65,
			reason: `Posted ${days} days ago.`
		};
		if (days <= 30) return {
			value: .4,
			reason: `Posted ${days} days ago — still worth a look.`
		};
		return {
			value: .2,
			reason: `Posted ${days} days ago; the role may be stale.`
		};
	}
	function scoreJob(job, profile, settings) {
		const description = job.description ?? "";
		const text = `${job.title}\n${description}\n${(job.tags ?? []).join(" ")}`;
		const title = titleMatchScore(job.title, profile.targetTitles);
		const keywords = keywordMatch(text, profile);
		const remote = remoteScore(job.remoteScope, settings);
		const timezone = timezoneFit(text);
		const salary = salarySignal(job.salary, description);
		const recency = recencyScore(job.postedAt);
		const components = [
			{
				key: "title",
				label: "Title fit",
				weight: .22,
				value: title.value,
				reason: title.reason
			},
			{
				key: "keywords",
				label: "CV overlap",
				weight: .28,
				value: keywords.value,
				reason: keywords.reason
			},
			{
				key: "remote",
				label: "Remote eligibility",
				weight: .2,
				value: remote.value,
				reason: remote.reason
			},
			{
				key: "timezone",
				label: "Time-zone fit",
				weight: .1,
				value: timezone.value,
				reason: timezone.reason
			},
			{
				key: "salary",
				label: "Compensation",
				weight: .1,
				value: salary.value,
				reason: salary.reason
			},
			{
				key: "recency",
				label: "Freshness",
				weight: .1,
				value: recency.value,
				reason: recency.reason
			}
		].map((component) => ({
			...component,
			points: Math.round(component.value * component.weight * 100)
		}));
		const total = components.reduce((sum, component) => sum + component.points, 0);
		const verdict = /metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(description) ? "Preview only — check the full description and eligibility" : total >= 80 ? "Strong fit — worth tailoring today" : total >= 65 ? "Good fit — tailor before applying" : total >= 50 ? "Stretch — verify the details first" : "Low priority for your search";
		return {
			total,
			components,
			matchedKeywords: keywords.matched,
			missingKeywords: keywords.missing,
			verdict
		};
	}
	// src/lib/sourceRules.ts
	function classifyJobicyGeo(jobGeo, description = "") {
		const geo = String(jobGeo ?? "").trim();
		if (hasPositiveOnsiteEvidence(description)) return {
			scope: "onsite",
			evidence: "Jobicy posting contains explicit hybrid/on-site work requirements."
		};
		if (italyExclusionEvidence(geo) || /exclude(?:d|s)?\s+italy|not\s+italy|italy\s+(?:excluded|not eligible)/i.test(geo)) return {
			scope: "country",
			evidence: "Jobicy geography explicitly excludes Italy: " + geo + "."
		};
		if (WORLDWIDE_LOCATION.test(geo)) return {
			scope: "worldwide",
			evidence: "Jobicy remote listing permits worldwide work: " + geo + "."
		};
		if (/\b(italy|italia)\b/i.test(geo)) return {
			scope: "region",
			evidence: "Jobicy remote listing explicitly includes Italy: " + geo + "."
		};
		if (/\b(europe|european|emea|european union|eu)\b/i.test(geo)) return {
			scope: "region",
			evidence: "Jobicy remote listing explicitly includes Europe/EMEA: " + geo + "."
		};
		if (geo && !/^(remote|remote only|work from home)$/i.test(geo)) return {
			scope: "country",
			evidence: "Jobicy remote listing is restricted to the listed geography: " + geo + "."
		};
		const detected = detectRemoteScope(description, geo);
		if (detected.scope === "worldwide" || detected.scope === "onsite" || detected.scope === "country") return {
			scope: detected.scope,
			evidence: detected.evidence
		};
		return {
			scope: "unknown",
			evidence: "Jobicy publishes this in its remote-jobs API, but eligible countries are not specified" + (geo ? " (" + geo + ")" : "") + "."
		};
	}
	function classifyHimalayasRestrictions(restrictions) {
		const values = restrictions.filter(Boolean);
		if (italyExclusionEvidence(...values)) return {
			scope: "country",
			evidence: "Himalayas explicitly excludes Italy."
		};
		if (!values.length || values.some((value) => WORLDWIDE_LOCATION.test(value.trim()))) return {
			scope: "worldwide",
			evidence: "Himalayas lists the role without a country restriction; worldwide applicants are eligible."
		};
		const location = values.join(", ");
		if (/(europe|european|emea|\beu\b|\bitaly\b|\bitalia\b|\bit\b)/i.test(location)) return {
			scope: "region",
			evidence: "Himalayas eligible candidate locations include Europe/Italy: " + location + "."
		};
		return {
			scope: "country",
			evidence: "Himalayas requires candidates to be located in: " + location + "."
		};
	}
	function isRelevantTitle(title) {
		const t = normalize(title);
		if (hasOffFamilyTitle(title)) return false;
		if (titleMatchScore(title, []).value === 1) return true;
		const learningFamily = /(instructional|learning experience|digital learning|learning design|learning designer|learning architect|learning content|learning solutions|learning partner|customer education|enablement|curriculum|educational|e-?learning|training|course design|course developer|course development|course creator|course instructor|course author|online course|courseware|l&d|l and d|\b(?:lx|lxd|id) designer\b|\bux\b|\bui design|user interface design|user experience|product design|product designer|interaction design|content design|service design|user research)/.test(t);
		const roleFamily = /(design|developer|architect|experience|content|partner|program|specialist|manager|consultant|trainer|educator|strategist|coach|analyst|designer|researcher)/.test(t);
		return learningFamily && roleFamily;
	}
	// scripts/himalayas.mjs
	var hour = 36e5;
	var pageBudget = 6;
	var iso = (ms) => new Date(ms).toISOString();
	var text$1 = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";
	var strings = (value) => Array.isArray(value) ? value.filter((v) => typeof v === "string" && v.length <= 120) : [];
	function himalayasSeconds(value) {
		if (value == null || value === "") return void 0;
		const raw = typeof value === "string" && !/^\d+$/.test(value) ? Date.parse(value) : Number(value);
		if (!Number.isFinite(raw) || raw <= 0 || raw > 864e13) return void 0;
		return Math.floor(raw >= 1e12 ? raw / 1e3 : raw);
	}
	function himalayasRetry(header, now) {
		const value = header?.trim();
		const after = value && /^\d+$/.test(value) ? now + Number(value) * 1e3 : Date.parse(value);
		return iso(Number.isFinite(after) && after > now && after < 864e13 ? after : now + hour);
	}
	function safeUrl(value) {
		try {
			const url = new URL(value);
			return typeof value === "string" && value.length <= 3e3 && url.protocol === "https:" && !url.username && !url.password;
		} catch {
			return false;
		}
	}
	function collect(item, seenAt, now, relevant, strip) {
		const title = text$1(item?.title, 300);
		if (!title || !relevant(title)) return;
		const applicationLink = item.applicationLink || item.guid;
		if (!safeUrl(applicationLink)) return;
		const guid = safeUrl(item.guid) ? item.guid : applicationLink;
		const description = strip(text$1(item.description, 8e4)) || strip(text$1(item.excerpt, 4e3));
		const pubDate = himalayasSeconds(item.pubDate);
		const expiryDate = himalayasSeconds(item.expiryDate);
		if (!description || item.expiryDate != null && !expiryDate || expiryDate && expiryDate * 1e3 <= now || !Number.isFinite(Date.parse(seenAt))) return;
		if (item.locationRestrictions != null && (!Array.isArray(item.locationRestrictions) || strings(item.locationRestrictions).length !== item.locationRestrictions.length)) return;
		return {
			guid,
			applicationLink,
			title,
			description: description.slice(0, 8e3),
			companyName: text$1(item.companyName, 240) || "Himalayas listing",
			locationRestrictions: strings(item.locationRestrictions),
			categories: strings(item.categories).slice(0, 12),
			parentCategories: strings(item.parentCategories).slice(0, 12),
			seniority: strings(item.seniority).slice(0, 10),
			employmentType: text$1(item.employmentType, 100),
			...Number.isFinite(item.minSalary) && Number.isFinite(item.maxSalary) ? {
				minSalary: item.minSalary,
				maxSalary: item.maxSalary,
				currency: text$1(item.currency, 8)
			} : {},
			pubDate,
			expiryDate,
			seenAt
		};
	}
	async function scanHimalayas({ previous, relevant, strip, request = fetch, clock = Date.now, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
		const start = clock();
		const old = previous?.version === 1 && previous.source === "Himalayas" && Array.isArray(previous.jobs) ? previous : {};
		const rows = /* @__PURE__ */ new Map();
		let nextPage = Number.isSafeInteger(old.nextPage) && old.nextPage >= 3 ? old.nextPage : 3;
		let cycleStartedAt = Number.isFinite(Date.parse(old.cycleStartedAt)) ? old.cycleStartedAt : iso(start);
		let fetchedAt = Number.isFinite(Date.parse(old.fetchedAt)) ? old.fetchedAt : null;
		let retryAt, reason, retryPage, requests = 0, received = 0;
		for (const item of old.jobs ?? []) {
			const job = collect(item, item.seenAt, start, relevant, (v) => v);
			if (job) rows.set(job.guid, job);
		}
		function finish() {
			const now = clock();
			const jobs = [...rows.values()].filter((j) => !j.expiryDate || j.expiryDate * 1e3 > now).sort((a, b) => (b.pubDate ?? 0) - (a.pubDate ?? 0) || a.guid.localeCompare(b.guid));
			return {
				version: 1,
				source: "Himalayas",
				checkedAt: iso(now),
				fetchedAt,
				status: reason ? "partial" : "ok",
				reason,
				retryAt,
				retryPage,
				nextPage,
				cycleStartedAt,
				requests,
				received,
				jobs
			};
		}
		if (Date.parse(old.retryAt) > start) {
			reason = "rate-limit";
			retryAt = old.retryAt;
			retryPage = old.requests === 1 ? 1 : old.retryPage;
			return finish();
		}
		const resume = old.reason === "rate-limit" && old.requests !== 1 && Number.isSafeInteger(old.retryPage) && old.retryPage > 0 ? old.retryPage : 1;
		const pages = [.../* @__PURE__ */ new Set([
			resume,
			1,
			2
		])];
		for (let page = Math.max(3, nextPage - 1); pages.length < pageBudget; page++) if (!pages.includes(page)) pages.push(page);
		const touched = /* @__PURE__ */ new Set();
		for (const page of pages) {
			if (requests) await wait(4e3);
			requests++;
			const url = "https://himalayas.app/jobs/api/search?country=IT&sort=recent&page=" + page;
			let data;
			try {
				const res = await request(url, {
					redirect: "error",
					signal: AbortSignal.timeout(15e3),
					headers: {
						Accept: "application/json",
						"User-Agent": "JobPilot/1.0 (https://github.com/gmphub/jobpilot)"
					}
				});
				if (!res.ok) {
					reason = res.status === 429 ? "rate-limit" : "unavailable";
					if (res.status === 429) retryAt = himalayasRetry(res.headers.get("retry-after"), clock());
					await res.body?.cancel().catch(() => {});
					retryPage = page;
					break;
				}
				data = await res.json();
			} catch {
				reason = "unavailable";
				retryPage = page;
				break;
			}
			if (!Array.isArray(data?.jobs)) {
				reason = "invalid";
				retryPage = page;
				break;
			}
			const now = clock();
			if (page === 1 && data.jobs.length) fetchedAt = iso(now);
			received += data.jobs.length;
			if (!data.jobs.length) {
				if (page === 1) {
					reason = "invalid";
					retryPage = 1;
					break;
				}
				if (pages[0] === page && page > 1) continue;
				for (const [id, job] of rows) if (Date.parse(job.seenAt) < Date.parse(cycleStartedAt)) rows.delete(id);
				cycleStartedAt = iso(now);
				nextPage = 3;
				break;
			}
			for (const item of data.jobs) {
				const job = collect(item, iso(now), now, relevant, strip);
				if (job && !touched.has(job.guid)) {
					rows.set(job.guid, job);
					touched.add(job.guid);
				} else if (!job && himalayasSeconds(item?.expiryDate) * 1e3 <= now) rows.delete(item?.guid || item?.applicationLink);
			}
			if (page === nextPage) nextPage++;
		}
		return finish();
	}
	// src/lib/scheduledFeed.ts
	function usableJob(job) {
		if (![
			job?.title,
			job?.company,
			job?.description,
			job?.source,
			job?.url
		].every((value) => typeof value === "string" && value.trim())) return false;
		if ([
			job.id,
			job.externalId,
			job.sourceUrl,
			job.location,
			job.remoteEvidence,
			job.employmentType,
			job.companyLogo,
			job.salary,
			job.postedAt
		].some((value) => value != null && typeof value !== "string")) return false;
		if (job.active !== void 0 && typeof job.active !== "boolean") return false;
		if (job.remoteScope !== void 0 && ![
			"worldwide",
			"region",
			"country",
			"onsite",
			"unknown"
		].includes(job.remoteScope)) return false;
		if (job.expiresAt !== void 0 && (job.source !== "Himalayas" || typeof job.expiresAt !== "string" || !Number.isFinite(Date.parse(job.expiresAt)))) return false;
		if (job.tags !== void 0 && (!Array.isArray(job.tags) || !job.tags.every((tag) => typeof tag === "string"))) return false;
		const employer = scheduledEmployerUrl(job);
		if (job.applyUrl !== void 0 && !employer) return false;
		return !!vacancyListingUrl(employer ?? job.url);
	}
	function usableScheduledSnapshot(data, now = Date.now()) {
		const generated = typeof data?.generatedAt === "string" ? Date.parse(data.generatedAt) : NaN;
		if (!Number.isFinite(generated) || generated > now + 3e5 || data.minScore !== void 0 && (!Number.isSafeInteger(data.minScore) || data.minScore < 0 || data.minScore > 100) || !Array.isArray(data.jobs) || data.unknownRemoteJobs !== void 0 && !Array.isArray(data.unknownRemoteJobs) || data.count !== void 0 && data.count !== data.jobs.length || data.unknownRemoteCount !== void 0 && data.unknownRemoteCount !== (data.unknownRemoteJobs?.length ?? 0)) return false;
		const sources = data.sources ?? [];
		if (!Array.isArray(sources) || !sources.every((s) => typeof s?.name === "string" && s.name.trim() && (s.status === "ok" || s.status === "error") && (s.message === void 0 || typeof s.message === "string") && [
			s.count,
			s.unknownRemoteCount,
			s.emails,
			s.entries
		].every((n) => n === void 0 || Number.isSafeInteger(n) && n >= 0)) || data.sourceErrorCount !== void 0 && data.sourceErrorCount !== sources.filter((s) => s.status === "error").length) return false;
		return data.jobs.every(usableJob) && (data.unknownRemoteJobs ?? []).every(usableJob);
	}
	// public/automation/linkedin-alerts.mjs
	/**
	* GMP JobPilot — LinkedIn job-alert importer (Gmail -> scheduled feed)
	*
	* Reads LinkedIn "job alert" emails from a Gmail mailbox (read-only scope),
	* extracts one entry per job, canonicalises the LinkedIn URL so the same job
	* seen in several emails is only imported once, and converts the entries to the
	* feed shape that scan.mjs already scores and publishes.
	*
	* Only title / company / location / canonical URL and the Easy Apply hint are kept. Email bodies,
	* senders and recipients are never written anywhere (the published feed is
	* public).
	*
	* No dependencies; Node 20+. Pure parsing functions are exported for tests.
	*
	* NOTE: the email parsers are heuristic. They were written against LinkedIn's
	* documented alert layout, not against real captured emails — validate them with
	* `node public/automation/linkedin-alerts.mjs --dry-run` once credentials exist,
	* and adjust the fixtures in scripts/test-linkedin-alerts.mts from a real sample.
	*/
	var SOURCE_NAME = "LinkedIn alert";
	var GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";
	var TOKEN_URL = "https://oauth2.googleapis.com/token";
	var JOB_URL_RE = /https?:\/\/(?:[a-z0-9-]+\.)*linkedin\.com\/(?:comm\/)?jobs\/view\/([^\s"'<>?#)]*)/i;
	/**
	* Returns { id, url } for any LinkedIn job-view link (tracking params, /comm/
	* prefix and slug forms all collapse to https://www.linkedin.com/jobs/view/<id>),
	* or null when the string is not a LinkedIn job link.
	*/
	function canonicalJobUrl(value = "") {
		const match = JOB_URL_RE.exec(value);
		if (!match || /[\\/?#=&@]/.test(value.slice(0, match.index))) return null;
		const segment = match[1].replace(/\/+$/, "");
		const id = /^(?:[^/]+-)?(\d{6,16})$/.exec(segment)?.[1];
		if (!id) return null;
		return {
			id,
			url: `https://www.linkedin.com/jobs/view/${id}`
		};
	}
	var NAMED_ENTITIES = {
		amp: "&",
		lt: "<",
		gt: ">",
		quot: "\"",
		apos: "'",
		nbsp: " ",
		middot: "·",
		ndash: "–",
		mdash: "—",
		rsquo: "’",
		lsquo: "‘",
		euro: "€"
	};
	function decodeEntities(value = "") {
		return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body) => {
			if (body[0] === "#") {
				const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
				return Number.isFinite(code) && code > 0 && code < 1114112 ? String.fromCodePoint(code) : " ";
			}
			return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
		});
	}
	var INVISIBLES = /[\u200b-\u200f\u00ad\u034f\u2060\ufeff]/g;
	function htmlToLines(html = "") {
		return decodeEntities(html.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<\/(?:p|div|tr|td|th|li|h[1-6]|table)>|<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(INVISIBLES, "").split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
	}
	var NOISE_LINE = new RegExp("^(?:" + [
		"view jobs?",
		"view job:?",
		"apply(?: now)?",
		"see all jobs?",
		"see more jobs?",
		"unsubscribe",
		"actively (?:recruiting|hiring)",
		"be an early applicant",
		"promoted",
		"new",
		"save",
		"\\d+\\s*(?:applicants?|connections?|school alumni|alumni)",
		"(?:\\d+|an?)\\s*(?:minutes?|hours?|days?|weeks?|months?)\\s+ago",
		"[€$£]\\s?\\d.*",
		"[-–—=_*•\\s]*"
	].join("|") + ")$", "i");
	function applyLabel(line) {
		if (/^(?:(?:linkedin\s+)?easy\s+apply|candidatura\s+(?:semplice|facile|facilitata|simplificada))$/i.test(line)) return "easy";
		if (/^(?:apply on (?:the )?company (?:web)?site|candidati sul sito (?:web )?dell[’']azienda|candidate-se no site da empresa)$/i.test(line)) return "external";
	}
	function mergeLabels(...labels) {
		if (labels.includes("external")) return "external";
		if (labels.includes("easy")) return "easy";
	}
	var isNoise = (line) => NOISE_LINE.test(line) || Boolean(applyLabel(line));
	function publicLabels({ title, company, location }) {
		return [
			title,
			company,
			location
		].every((value) => {
			if (value == null || value === "") return true;
			if (typeof value !== "string" || value.length > 200) return false;
			const text = decodeEntities(value).normalize("NFKC");
			return !/[\p{Cc}\p{Cf}<>@]|%40|(?:https?|mailto|tel|file):|\/\/|www\.|\.[a-z]{2,}[/?#]|\.(?:pdf|docx?)\b|(?:\d[ ().-]*){7}|\b(?:token|secret|password)\s*=/iu.test(text) && !/\b(?:this (?:e-?mail|message)|you(?:'re| are) receiving|unsubscribe|manage (?:your )?(?:alerts|notifications|preferences)|questa (?:e-?mail|comunicazione)|annulla iscrizione|este e-?mail|cancelar inscrição)\b/iu.test(text);
		});
	}
	function splitCompanyLocation(line) {
		const parts = line.split(/\s+·\s+/);
		return {
			company: parts[0].trim(),
			location: (parts[1] ?? "").trim()
		};
	}
	function looksLikeLocation(line) {
		return line.length <= 80 && (/,|\bremote\b|\bhybrid\b|\bitaly\b|\bemea\b|\beurope\b/i.test(line) || line.split(" ").length <= 3);
	}
	function interpretBlock(lines) {
		if (lines.length === 0) return null;
		const [title, second = "", third = ""] = lines;
		let company = "";
		let location = "";
		if (second) {
			if (/\s·\s/.test(second)) ({company, location} = splitCompanyLocation(second));
			else {
				company = second;
				if (third && looksLikeLocation(third)) location = third;
			}
		}
		return {
			title,
			company,
			location
		};
	}
	/** Plain-text part: `title / company / location / View job: <url>` blocks. */
	function parseAlertText(text = "") {
		const lines = text.replace(/\r/g, "").split("\n").map((line) => line.replace(INVISIBLES, "").trim());
		const entries = [];
		lines.forEach((line, index) => {
			const found = canonicalJobUrl(line);
			if (!found) return;
			const block = [];
			let label = applyLabel(line.slice(0, JOB_URL_RE.exec(line).index).replace(/[:\s]+$/, ""));
			let footer = true;
			for (let i = index - 1; i >= 0 && block.length < 3; i -= 1) {
				const prior = lines[i];
				if (!prior) {
					if (block.length) break;
					footer = false;
					continue;
				}
				if (canonicalJobUrl(prior)) break;
				if (footer && !block.length) label = mergeLabels(label, applyLabel(prior));
				if (isNoise(prior)) continue;
				block.unshift(prior);
			}
			const parsed = interpretBlock(block);
			entries.push({
				...found,
				title: parsed?.title ?? "",
				company: parsed?.company ?? "",
				location: parsed?.location ?? "",
				applyLabel: label
			});
		});
		return entries.filter(publicLabels);
	}
	function cardLabel(detail) {
		let depth = 0;
		for (const tag of detail.matchAll(/<(\/?)(?:div|tr|td|li|table|section)\b[^>]*>|<footer\b/gi)) {
			if (tag[1] === void 0 || tag[1] === "/" && !depth) {
				detail = detail.slice(0, tag.index);
				break;
			}
			depth += tag[1] ? -1 : 1;
		}
		let linkedLabel;
		const unlinked = detail.replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, (_, content) => {
			if (applyLabel(htmlToLines(content).join(" ")) === "external") linkedLabel = "external";
			return " ";
		});
		return mergeLabels(linkedLabel, ...htmlToLines(unlinked).map(applyLabel));
	}
	/** HTML part: title link followed by company / location lines. */
	function parseAlertHtml(html = "") {
		html = html.replace(/<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>/gi, " ");
		const anchorRe = /<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi;
		const anchors = [];
		const labels = /* @__PURE__ */ new Map();
		for (const match of html.matchAll(anchorRe)) {
			const href = decodeEntities(match[1] ?? match[2] ?? "").trim();
			if (JOB_URL_RE.exec(href)?.index !== 0) continue;
			const found = canonicalJobUrl(href);
			if (!found) continue;
			const text = htmlToLines(match[3]).join(" ").trim();
			const imageAlt = /<img\b[^>]*\salt\s*=\s*["']([^"']+)["']/i.exec(match[3])?.[1];
			const label = applyLabel(text || decodeEntities(imageAlt).trim());
			if (label) labels.set(found.id, mergeLabels(labels.get(found.id), label));
			anchors.push({
				...found,
				start: match.index,
				end: match.index + match[0].length,
				text
			});
		}
		const byId = /* @__PURE__ */ new Map();
		anchors.forEach((anchor, index) => {
			if (byId.has(anchor.id)) return;
			if (!anchor.text || isNoise(anchor.text) || anchor.text.length > 200) return;
			const next = anchors.slice(index + 1).find((other) => other.id !== anchor.id);
			const detailEnd = Math.min(next ? next.start : html.length, anchor.end + 1500);
			const fragment = html.slice(anchor.end, detailEnd);
			const detail = htmlToLines(fragment).filter((line) => !isNoise(line));
			labels.set(anchor.id, mergeLabels(labels.get(anchor.id), cardLabel(fragment)));
			const parsed = interpretBlock([anchor.text, ...detail]);
			byId.set(anchor.id, {
				id: anchor.id,
				url: anchor.url,
				...parsed
			});
		});
		for (const anchor of anchors) if (!byId.has(anchor.id)) byId.set(anchor.id, {
			id: anchor.id,
			url: anchor.url,
			title: "",
			company: "",
			location: ""
		});
		return [...byId.values()].filter(publicLabels).map((entry) => ({
			...entry,
			applyLabel: labels.get(entry.id)
		}));
	}
	var complete = (entry) => Boolean(entry?.title && entry?.company);
	/** Merge the plain-text and HTML parses of one email, one entry per job id. */
	function parseAlertMessage({ text = "", html = "", receivedAt } = {}) {
		const fromText = new Map(dedupeEntries(parseAlertText(text)).map((entry) => [entry.id, entry]));
		const fromHtml = new Map(parseAlertHtml(html).map((entry) => [entry.id, entry]));
		return [.../* @__PURE__ */ new Set([...fromText.keys(), ...fromHtml.keys()])].map((id) => {
			const a = fromText.get(id);
			const b = fromHtml.get(id);
			return {
				...complete(a) ? a : complete(b) ? b : a?.title ? a : b ?? a,
				id,
				url: `https://www.linkedin.com/jobs/view/${id}`,
				postedAt: receivedAt,
				applyLabel: mergeLabels(a?.applyLabel, b?.applyLabel)
			};
		});
	}
	/** Dedupe by canonical URL across emails, keeping the most complete record. */
	function dedupeEntries(entries) {
		const seen = /* @__PURE__ */ new Map();
		for (const entry of entries) {
			const existing = seen.get(entry.id);
			if (!existing) seen.set(entry.id, entry);
			else {
				const best = !complete(existing) && complete(entry) ? entry : existing;
				seen.set(entry.id, {
					...best,
					postedAt: existing.postedAt ?? entry.postedAt,
					applyLabel: mergeLabels(existing.applyLabel, entry.applyLabel)
				});
			}
		}
		return [...seen.values()];
	}
	/** Shape matches the other scan.mjs sources (scan.mjs adds remoteScope + score). */
	function toFeedJob(entry) {
		if (!publicLabels(entry)) return null;
		const title = entry.title || "LinkedIn job (open to see title)";
		const company = entry.company || "Unknown company";
		const location = entry.location || "";
		const where = location ? ` in ${location}` : "";
		return {
			id: `linkedin:${entry.id}`,
			source: SOURCE_NAME,
			title,
			company,
			location,
			url: entry.url,
			postedAt: entry.postedAt,
			tags: entry.applyLabel === "easy" ? ["LinkedIn job alert", "LinkedIn Easy Apply"] : ["LinkedIn job alert"],
			description: `LinkedIn job alert match: ${title} at ${company}${where}. The alert email carries no job description — open the posting on LinkedIn for the full text.`
		};
	}
	function linkedInConfigFromEnv(env = process.env) {
		const clientId = env.GMAIL_CLIENT_ID;
		const clientSecret = env.GMAIL_CLIENT_SECRET;
		const refreshToken = env.GMAIL_REFRESH_TOKEN;
		if (!clientId || !clientSecret || !refreshToken) return null;
		const days = Number(env.GMAIL_ALERT_DAYS) > 0 ? Math.min(30, Number(env.GMAIL_ALERT_DAYS)) : 3;
		return {
			clientId,
			clientSecret,
			refreshToken,
			query: env.GMAIL_ALERT_QUERY || `from:(linkedin.com) {from:jobalerts-noreply@linkedin.com subject:"job alert" subject:"job recommendations" subject:"vagas" subject:"oportunidades de emprego"} newer_than:${days}d`,
			maxMessages: 100
		};
	}
	function isLinkedInSender(from = "") {
		const address = (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();
		return /@(?:[a-z0-9-]+\.)*linkedin\.com$/.test(address);
	}
	async function getAccessToken({ clientId, clientSecret, refreshToken }, fetchImpl = fetch) {
		const response = await fetchImpl(TOKEN_URL, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				client_id: clientId,
				client_secret: clientSecret,
				refresh_token: refreshToken,
				grant_type: "refresh_token"
			})
		});
		if (!response.ok) {
			const body = await response.json().catch(() => ({}));
			const code = [
				"invalid_client",
				"invalid_grant",
				"unauthorized_client",
				"invalid_scope",
				"invalid_request",
				"temporarily_unavailable"
			].includes(body?.error) ? body.error : `HTTP ${response.status}`;
			if (code === "invalid_client") throw new Error("Gmail token refresh failed: invalid_client (check the OAuth client ID and matching client secret for the alert importer)");
			throw new Error(`Gmail token refresh failed: ${code}${code === "invalid_grant" ? " (refresh token revoked or expired — OAuth apps left in \"Testing\" expire tokens after 7 days; publish the app or re-mint the token)" : ""}`);
		}
		const data = await response.json();
		if (!data.access_token) throw new Error("Gmail token refresh returned no access token");
		return data.access_token;
	}
	async function gmailGet(path, token, fetchImpl) {
		const response = await fetchImpl(`${GMAIL_API}${path}`, { headers: {
			Authorization: `Bearer ${token}`,
			Accept: "application/json"
		} });
		if (!response.ok) throw new Error(`Gmail API ${path.split("?")[0]} failed: HTTP ${response.status}`);
		return response.json();
	}
	async function listMessageIds({ query, maxMessages = 100 }, token, fetchImpl = fetch) {
		const ids = [];
		let pageToken = "";
		do {
			const params = new URLSearchParams({
				q: query,
				maxResults: String(Math.min(50, maxMessages - ids.length))
			});
			if (pageToken) params.set("pageToken", pageToken);
			const data = await gmailGet(`/messages?${params}`, token, fetchImpl);
			ids.push(...(data.messages ?? []).map((message) => message.id));
			pageToken = data.nextPageToken ?? "";
		} while (pageToken && ids.length < maxMessages);
		return ids;
	}
	var decodeBase64Url = (data = "") => Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
	/** Walk a Gmail MIME payload and return its text/plain and text/html bodies. */
	function extractBodies(payload) {
		const bodies = {
			text: "",
			html: ""
		};
		const visit = (part) => {
			if (!part) return;
			if (part.mimeType === "text/plain" && part.body?.data) bodies.text += decodeBase64Url(part.body.data);
			else if (part.mimeType === "text/html" && part.body?.data) bodies.html += decodeBase64Url(part.body.data);
			(part.parts ?? []).forEach(visit);
		};
		visit(payload);
		return bodies;
	}
	var header = (payload, name) => payload?.headers?.find((item) => item.name?.toLowerCase() === name)?.value ?? "";
	async function fetchLinkedInAlertEntries(config, fetchImpl = fetch) {
		const token = await getAccessToken(config, fetchImpl);
		const ids = await listMessageIds(config, token, fetchImpl);
		const stats = {
			messages: ids.length,
			skippedSender: 0,
			entries: 0
		};
		const entries = [];
		for (const id of ids) {
			const message = await gmailGet(`/messages/${id}?format=full`, token, fetchImpl);
			if (!isLinkedInSender(header(message.payload, "from"))) {
				stats.skippedSender += 1;
				continue;
			}
			const { text, html } = extractBodies(message.payload);
			const receivedAt = message.internalDate ? new Date(Number(message.internalDate)).toISOString() : void 0;
			entries.push(...parseAlertMessage({
				text,
				html,
				receivedAt
			}));
		}
		const unique = dedupeEntries(entries);
		stats.entries = unique.length;
		return {
			entries: unique,
			stats
		};
	}
	/** Convenience wrapper used by scan.mjs. Returns { jobs, stats } in feed shape. */
	async function fetchLinkedInAlertJobs(config, fetchImpl = fetch) {
		const { entries, stats } = await fetchLinkedInAlertEntries(config, fetchImpl);
		return {
			jobs: entries.map(toFeedJob).filter(Boolean),
			stats
		};
	}
	// scripts/linkedin-filter.mjs
	function posting$2(raw) {
		try {
			const url = new URL(raw);
			if (!/^(?:https?:)$/.test(url.protocol) || url.username || url.password || url.port || !/(^|\.)linkedin\.com$/i.test(url.hostname)) return;
			return canonicalJobUrl(url.origin + url.pathname);
		} catch {
			return;
		}
	}
	var remote = /\b(?:remote|work from (?:home|anywhere)|home[- ]based|distributed team)\b/i;
	var localOnly = /\b(?:austria|belgium|bulgaria|croatia|cyprus|czechia|czech republic|denmark|estonia|finland|france|germany|greece|hungary|iceland|ireland|latvia|lithuania|luxembourg|malta|netherlands|norway|poland|portugal|romania|slovakia|slovenia|spain|sweden|switzerland|ukraine|uk|united kingdom|usa?|united states|canada|australia|india)\s*[- ]\s*only\b/i;
	/** Shared notification and feed candidates. An unknown remote geography is not proof of eligibility. */
	function filterLinkedIn(jobs, minScore, { detectScope, isItalyEligibleRemote, isUnknownRemoteCandidate, relevant, scoreJob }) {
		const floor = Number.isFinite(minScore) ? minScore : 40;
		const matches = /* @__PURE__ */ new Map();
		for (const raw of jobs) {
			if (!raw || raw.active === false || raw.source && raw.source !== "LinkedIn alert" || ["onsite", "country"].includes(raw.remoteScope)) continue;
			const link = posting$2(raw.url);
			const title = String(raw.title ?? "").trim();
			if (!link || !relevant(title)) continue;
			const location = String(raw.location ?? "").trim();
			const description = String(raw.description ?? "").trim();
			const detail = /^LinkedIn job alert match\b/i.test(description) ? "" : description;
			const evidence = [
				title,
				location,
				detail
			].join("\n");
			if (!remote.test(evidence) || localOnly.test(evidence) || /\b(?:no|excluding|except) (?:italy|italia)\b/i.test(evidence)) continue;
			const scope = detectScope(detail || (remote.test(title) ? "Remote" : ""), location);
			const geo = {
				title,
				location,
				description: detail,
				remoteScope: scope.scope,
				remoteEvidence: scope.evidence
			};
			if (!isItalyEligibleRemote(geo) && !isUnknownRemoteCandidate(geo)) continue;
			const job = {
				...raw,
				...geo,
				id: "linkedin:" + link.id,
				url: link.url,
				source: SOURCE_NAME,
				company: String(raw.company ?? "").trim() || "Unknown company",
				description,
				tags: Array.isArray(raw.tags) ? raw.tags : []
			};
			const scored = {
				...job,
				...scoreJob(job)
			};
			if (scored.score >= floor && (!matches.has(link.id) || matches.get(link.id).score < scored.score)) matches.set(link.id, scored);
		}
		return [...matches.values()].sort((a, b) => b.score - a.score);
	}
	// scripts/linkedin-destinations.mjs
	var trmIds = /* @__PURE__ */ new Set(["4474110967", "4474117585"]);
	var trmTitle = "Instructional Designer, OSINT Training – TRM Academy";
	var trm = "https://jobs.ashbyhq.com/trm-labs/7299a0d3-527f-4119-8d6a-7b64a020b169";
	var uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
	var norm = (value) => typeof value === "string" ? value.normalize("NFKC").replace(/[‐‑‒–—−]/g, "-").replace(/\s+/g, " ").trim().toLowerCase() : "";
	var compact = (value) => value.replace(/[ ._-]/g, "");
	var words = (s) => norm(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
	var boards = {
		ashby: (tenant) => "https://api.ashbyhq.com/posting-api/job-board/" + tenant,
		lever: (tenant) => "https://api.lever.co/v0/postings/" + tenant + "?mode=json",
		leverEU: (tenant) => "https://api.eu.lever.co/v0/postings/" + tenant + "?mode=json",
		greenhouse: (tenant) => "https://boards-api.greenhouse.io/v1/boards/" + tenant + "/jobs?content=true"
	};
	function posting$1(url) {
		const match = /^https:\/\/(jobs\.ashbyhq\.com|jobs(?:\.eu)?\.lever\.co|(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io)\/([a-zA-Z0-9_-]{3,63})\/(.+)$/.exec(url);
		if (!match) return;
		const [, host, tenant, tail] = match;
		const id = tail.replace(/^jobs\//, "").split("/")[0];
		const base = "https://" + host + "/" + tenant + "/";
		if (host.endsWith("greenhouse.io")) {
			if (/^\d+$/.test(id) && url === base + "jobs/" + id) return {
				site: "greenhouse",
				tenant,
				id,
				url
			};
		} else if (uuid.test(id)) {
			const site = host === "jobs.ashbyhq.com" ? "ashby" : host === "jobs.eu.lever.co" ? "leverEU" : "lever";
			if (url === base + id || url === base + id + (site === "ashby" ? "/application" : "/apply")) return {
				site,
				tenant,
				id,
				url: base + id
			};
		}
	}
	function employer(job) {
		const title = norm(job.title), company = norm(job.company), key = compact(company);
		if (!title || !/^[a-z0-9]{3,63}$/.test(key) || /^(unknown(company)?|jobs?|careers?|boards?|apply|www|en|linkedin|company)$/.test(key)) return;
		const slug = company.replace(/[ ._-]+/g, "-").replace(/^-|-$/g, "");
		return {
			title,
			company,
			key,
			slugs: [.../* @__PURE__ */ new Set([slug, key])]
		};
	}
	function availableForDiscovery(job, now) {
		return !!job && !job.applicationUrl && !job.manualImportAt && !job.appliedAt && !job.submittedAt && !job.applicationStatus && !job.attemptedAt && (!job.state || job.state === "new") && (!job.status || job.status === "new") && activeListing(job, now);
	}
	function identity(job, existingJobs, now) {
		const match = /^https:\/\/www\.linkedin\.com\/jobs\/view\/(\d{6,16})\/?$/.exec(job?.url);
		if (!match || job.id !== "linkedin:" + match[1] || job.source !== "LinkedIn alert" || job.externalId != null && String(job.externalId) !== match[1] || job.applyUrl || !availableForDiscovery(job, now) || ["onsite", "country"].includes(job.remoteScope)) return;
		const found = employer(job);
		if (!found) return;
		const { title, company, key } = found;
		let target;
		if (trmIds.has(match[1])) {
			if (company !== "trm labs" || title !== norm(trmTitle)) return;
			target = posting$1(trm);
		}
		for (const other of existingJobs) {
			if (norm(other?.company) !== company || norm(other?.title) !== title) continue;
			if (!availableForDiscovery(other, now)) return;
			const ats = posting$1(other.applyUrl || other.url);
			if (other.applyUrl && (!ats || compact(ats.tenant.toLowerCase()) !== key)) return;
			if (!ats || compact(ats.tenant.toLowerCase()) !== key) continue;
			if (target && target.url !== ats.url) return;
			target = ats;
		}
		return {
			...found,
			target
		};
	}
	function activeListing(job, now) {
		if (job.active === false || job.isListed === false || job.closed || job.expired || job.isClosed || job.isExpired || job.closedAt || job.isOpen === false || job.status && ![
			"open",
			"active",
			"published",
			"new",
			"listed"
		].includes(norm(job.status))) return false;
		for (const date of [
			job.expiresAt,
			job.expiryDate,
			job.curatedExpiresAt,
			job.application_deadline
		]) {
			if (date == null) continue;
			if (typeof date !== "number" && typeof date !== "string") return false;
			const time = typeof date === "number" || /^\d+$/.test(date) ? Number(date) * (Number(date) < 1e12 ? 1e3 : 1) : Date.parse(date);
			if (!Number.isFinite(time) || time <= now) return false;
		}
		return true;
	}
	function requisition(value, key) {
		const parts = norm(value).split(":");
		const id = parts.pop();
		if (uuid.test(id) || /^\d+$/.test(id) && compact(parts.pop() || "") === key) return id;
	}
	function paragraphs(description) {
		if (typeof description !== "string") return [];
		const boilerplate = /\b(equal (?:employment )?opportunity|discrimination|regardless of|privacy policy|reasonable accommodation|employee benefits|about (?:us|the company))\b/;
		return plain(description.slice(0, 8e3)).split("\n").map(words).filter((p) => {
			if (p.length < 120 || boilerplate.test(p)) return false;
			const tokens = p.split(" ");
			return tokens.length >= 20 && new Set(tokens).size >= 15;
		});
	}
	var directDomains = [
		"linkedin.com",
		"lnkd.in",
		"ashbyhq.com",
		"lever.co",
		"greenhouse.io",
		"workable.com",
		"smartrecruiters.com",
		"bamboohr.com",
		"jobs.dou.ua",
		"recruitee.com",
		"myworkdayjobs.com",
		"teamtailor.com",
		"icims.com",
		"jobvite.com",
		"applytojob.com",
		"breezy.hr",
		"personio.de",
		"personio.com",
		"rippling.com",
		"workday.com",
		"myworkdaysite.com"
	];
	function boardIdentity(job, now) {
		if (!job || !norm(job.source) || !norm(job.id) || typeof job.url !== "string" || job.applyUrl || job.applicationUrl || /linkedin/i.test(job.source) || /(?:^|:)linkedin:/i.test(job.id) || !activeListing(job, now)) return;
		let url;
		try {
			url = new URL(job.url);
		} catch {
			return;
		}
		const host = url.hostname.replace(/\.$/, "");
		if (url.protocol !== "https:" || url.username || url.password || url.port || !host.includes(".") || directDomains.some((domain) => host === domain || host.endsWith("." + domain))) return;
		const found = employer(job);
		if (!found || ["remote", "confidential"].includes(found.key)) return;
		const ids = new Set([job.id, job.externalId].map((v) => requisition(v, found.key)).filter(Boolean));
		if (ids.size > 1) return;
		const [id] = ids;
		const evidence = id ? [] : paragraphs(job.description);
		if (!id && !evidence.length) return;
		return {
			...found,
			id,
			evidence
		};
	}
	function sameOpening(candidate, record, post, existingJobs, now) {
		for (const other of existingJobs) {
			if (norm(other?.company) !== candidate.company || norm(other?.title) !== candidate.title || !activeListing(other, now)) continue;
			const known = posting$1(other.applyUrl || other.url);
			if (known && known.url !== post.url) return false;
		}
		if (candidate.id) return candidate.id === String(record.id);
		const body = " " + words(post.description) + " ";
		const matches = candidate.evidence.filter((p) => body.includes(" " + p + " "));
		if (!matches.length) return false;
		for (const board of candidate.lookups) for (const other of board.rows) {
			if (other === record) continue;
			const text = " " + words(fields(board.site, other).description) + " ";
			for (let i = matches.length - 1; i >= 0; i--) if (text.includes(" " + matches[i] + " ")) matches.splice(i, 1);
			if (!matches.length) return false;
		}
		return true;
	}
	async function boardJobs(url, site, request, timeoutMs) {
		const response = await request(url, {
			credentials: "omit",
			redirect: "error",
			signal: AbortSignal.timeout(timeoutMs)
		});
		if (response.redirected || response.url && response.url !== url) throw Error("Unexpected board");
		if (response.status === 404) return [];
		if (!response.ok || !/^application\/json\b/i.test(response.headers.get("content-type"))) throw Error("Board unavailable");
		const decoder = new TextDecoder();
		let bytes = 0, text = "";
		for await (const chunk of response.body) {
			bytes += chunk.byteLength;
			if (bytes > 8e6) throw Error("Oversized board");
			text += decoder.decode(chunk, { stream: true });
		}
		const data = JSON.parse(text + decoder.decode());
		const jobs = site.startsWith("lever") ? data : data.jobs;
		if (!Array.isArray(jobs)) throw Error("Malformed board");
		return jobs.filter((j) => j && (site !== "ashby" || j.isListed === true));
	}
	function plain(html = "") {
		const entities = {
			amp: "&",
			lt: "<",
			gt: ">",
			nbsp: " ",
			quot: "\"",
			apos: "'",
			ndash: "–",
			mdash: "—"
		};
		const decode = (s) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (original, entity) => {
			if (!entity.startsWith("#")) return entities[entity] ?? original;
			const code = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
			return code >= 32 && code <= 1114111 ? String.fromCodePoint(code) : " ";
		});
		return decode(decode(html)).replace(/<\/?(?:p|li|br|h[1-6]|div)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, " ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
	}
	function fields(site, job) {
		if (site === "ashby") return {
			url: job.jobUrl,
			company: job.companyName,
			description: job.descriptionPlain,
			locations: [job.location, ...(job.secondaryLocations ?? []).map((s) => s.location)],
			work: norm(job.workplaceType)
		};
		if (site === "greenhouse") {
			const location = job.location?.name;
			const work = /\bhybrid\b|\bon[- ]?site\b/i.test(location) ? "onsite" : /\bremote\b/i.test(location) ? "remote" : "";
			return {
				url: job.absolute_url,
				company: job.company_name,
				description: plain(job.content),
				locations: [location],
				work
			};
		}
		return {
			url: job.hostedUrl,
			company: job.companyName,
			description: [
				job.descriptionPlain,
				...(job.lists ?? []).flatMap((l) => [l.text, plain(l.content)]),
				job.additionalPlain
			].filter(Boolean).join("\n\n"),
			locations: [job.categories?.location, ...job.categories?.allLocations ?? []],
			work: norm(job.workplaceType)
		};
	}
	function verified(rows, { company, target }, original, now = Date.now()) {
		if (rows.length !== 1) return;
		const { site, tenant, job } = rows[0];
		const info = fields(site, job);
		const post = posting$1(info.url);
		if (!post || post.site !== site || post.tenant !== tenant || post.id !== String(job.id) || post.url !== info.url || target && target.url !== post.url || job.applyUrl && posting$1(job.applyUrl)?.url !== post.url || original.applyUrl && posting$1(original.applyUrl)?.url !== post.url || !activeListing(job, now) || typeof info.description !== "string" || !info.description.trim() || typeof info.locations[0] !== "string" || !info.locations[0].trim()) return;
		if (info.company ? norm(info.company) !== company : !target && !(" " + words(info.description) + " ").includes(" " + words(company) + " ")) return;
		if (info.work === "remote" && job.isRemote === false) return;
		return info;
	}
	function details(post, detectScope) {
		const places = post.locations.filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim());
		let description = post.description.trim();
		if (post.work !== "remote") {
			if (![
				"hybrid",
				"onsite",
				"on-site"
			].includes(post.work)) return;
			return {
				location: places[0],
				description,
				remoteScope: "onsite",
				remoteEvidence: post.work
			};
		}
		if (/^\s*-?\s*Onsite\. This is a distributed role with no onsite requirement\.\s*$/im.test(description)) description = description.replace(/^HOURS, TRAVEL, AND ONSITE$/im, "HOURS, TRAVEL, AND ATTENDANCE").replace(/Onsite\. This is a distributed role with no onsite requirement\./i, "This is a distributed role with no requirement to attend an office.");
		const eligible = places.find((p) => /^(?:remote\s*[-–·,:(]\s*)?(?:emea|eu|europe|european union|italy|italia|worldwide|global)(?:\)|\s*\(remote\))?$/i.test(p));
		const place = eligible || places[0];
		const location = /\bremote\b/i.test(place) ? place : "Remote – " + place;
		const scope = detectScope?.(description, location);
		if (["country", "onsite"].includes(scope?.scope)) return {
			location,
			description,
			remoteScope: scope.scope,
			remoteEvidence: scope.evidence
		};
		const remoteScope = eligible ? /worldwide|global/i.test(eligible) ? "worldwide" : "region" : /^remote$/i.test(place) ? "unknown" : "country";
		return {
			location,
			description,
			remoteScope,
			remoteEvidence: "Employer lists " + location + "."
		};
	}
	function rotate(items, count, hour) {
		if (!items.length) return items;
		const start = hour % items.length;
		return items.slice(start).concat(items.slice(0, start)).slice(0, count);
	}
	async function enrichLinkedInMatches(jobs, options) {
		return enrichCatalogue(jobs, options, true);
	}
	async function enrichBoardMatches(jobs, options) {
		return enrichCatalogue(jobs, options, false);
	}
	async function enrichCatalogue(jobs, { existingJobs = [], fetchImpl = globalThis.fetch, timeoutMs = 5e3, detectScope, now = Date.now() } = {}, linkedIn) {
		const result = jobs.slice();
		const candidates = jobs.map((job, i) => ({
			i,
			...linkedIn ? identity(job, existingJobs, now) : boardIdentity(job, now)
		})).filter((c) => c.title);
		const hour = Math.floor(now / 36e5);
		const selected = rotate([...new Set(candidates.filter((c) => !c.target).map((c) => c.company))], 4, hour);
		const lookups = /* @__PURE__ */ new Map();
		function add(site, tenant) {
			const url = boards[site](tenant);
			if (!lookups.has(url)) lookups.set(url, {
				site,
				tenant,
				url
			});
			return lookups.get(url);
		}
		for (const c of candidates) if (c.target) c.lookups = [add(c.target.site, c.target.tenant)];
		for (const company of selected) for (const c of candidates) if (!c.target && company === c.company) c.lookups = c.slugs.flatMap((tenant) => Object.keys(boards).map((site) => add(site, tenant)));
		const queue = lookups.values();
		const deadline = Date.now() + 15e3;
		async function worker() {
			for (const item of queue) {
				const remaining = deadline - Date.now();
				if (remaining <= 0) return;
				try {
					item.rows = await boardJobs(item.url, item.site, fetchImpl, Math.min(remaining, timeoutMs));
				} catch {}
			}
		}
		await Promise.all([
			worker(),
			worker(),
			worker(),
			worker()
		]);
		for (const c of candidates) {
			if (!c.lookups?.every((l) => l.rows)) continue;
			try {
				const hits = c.lookups.flatMap((l) => l.rows.filter((r) => norm(l.site.startsWith("lever") ? r.text : r.title) === c.title).map((job) => ({
					site: l.site,
					tenant: l.tenant,
					job
				})));
				const post = verified(hits, c, jobs[c.i], now);
				const info = post && details(post, detectScope);
				if (!info) continue;
				if (linkedIn) result[c.i] = {
					...jobs[c.i],
					...info,
					applyUrl: post.url
				};
				else {
					const record = hits[0].job;
					if (!activeListing(record, now) || ["country", "onsite"].includes(info.remoteScope) || !sameOpening(c, record, post, existingJobs, now)) continue;
					result[c.i] = {
						...jobs[c.i],
						applyUrl: record.applyUrl || post.url
					};
				}
			} catch {}
		}
		return result;
	}
	// scripts/board-destinations.mjs
	var decode = (value) => String(value ?? "").replace(/&(?:amp|apos|quot|nbsp|ndash|mdash|#(?:\d+|x[\da-f]+));/gi, (token) => {
		const name = token.slice(1, -1).toLowerCase();
		if (name[0] !== "#") return {
			amp: "&",
			apos: "'",
			quot: "\"",
			nbsp: " ",
			ndash: "–",
			mdash: "—"
		}[name];
		const n = name[1] === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
		return n > 31 && n <= 1114111 ? String.fromCodePoint(n) : "";
	});
	var text = (s) => decode(String(s ?? "").replace(/<[^>]*>/g, " ")).normalize("NFKC").toLowerCase().replace(/[‐‑‒–—−]/g, "-").replace(/\s+/g, " ").trim();
	var same = (a, b) => !!text(a) && text(a) === text(b);
	var attr = (tag, name) => {
		const matches = [...tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].filter((m) => m[1].toLowerCase() === name);
		if (matches.length !== 1) return "";
		const [, , a, b, c] = matches[0];
		return decode(a ?? b ?? c);
	};
	var key = (url) => posting(url)?.key ?? applicationPortalKey(url);
	function restrictedToUS(value) {
		const s = text(value).replace(/\bu\.s\.(?:a\.)?/g, "united states");
		return /\bthis (?:role|position) is remote and may be located anywhere in the united states[.!]/.test(s) || /\b(?:applicants?|candidates?|you) must (?:have permanent (?:work )?authorization to work in|reside in) the united states(?:[.!]|$| and be authorized to work in the united states)/.test(s) || /\b(?:u\.?s\.?|united states) person required\s*[:=]\s*yes\b/.test(s);
	}
	function listingTitle(job, html) {
		const headings = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)];
		const title = text(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]);
		const company = text(job.company);
		return {
			exact: headings.length === 1 && same(headings[0][1], job.title),
			employer: (" " + title.replace(/[|·]/g, " ") + " ").includes(" " + company + " ")
		};
	}
	function applyLink(job, href) {
		if (job.source !== "LinkedIn alert") return href;
		try {
			const target = new URL(href, "https://www.linkedin.com");
			if (target.origin !== "https://www.linkedin.com" || target.username || target.password) return href;
			const external = /^\/jobs\/view\/externalApply\/(\d+)\/?$/.exec(target.pathname);
			if (!external || "linkedin:" + external[1] !== job.id || target.searchParams.getAll("url").length !== 1) return "";
			return target.searchParams.get("url");
		} catch {
			return "";
		}
	}
	function inspectPublicListing(job, html) {
		if (!html || typeof html !== "string" || html.length > 15e5) return {};
		const { exact, employer } = listingTitle(job, html);
		if (exact && employer) {
			const description = html.match(/<div\b[^>]*class="show-more-less-html__markup[^"]*"[^>]*>([\s\S]*?)<\/div>/i)?.[1];
			if (description && restrictedToUS(description)) return { restricted: true };
		}
		return inspectBoardPage(job, html);
	}
	var values = (value) => Array.isArray(value) ? value : [value];
	var schemaName = (value) => typeof value === "string" ? value.replace(/^https?:\/\/schema\.org\//, "") : "";
	var types = (node) => values(node?.["@type"]).map(schemaName);
	var expired = (date) => date !== void 0 && (typeof date !== "string" || !(Date.parse(date) > Date.now()));
	function applicationTargets(action, add) {
		if (types(action).some((t) => ![
			"ApplyAction",
			"Action",
			"Thing"
		].includes(t)) || expired(action.endTime) || expired(action.validThrough) || action.actionStatus !== void 0 && schemaName(action.actionStatus?.["@id"] ?? action.actionStatus) !== "PotentialActionStatus") return false;
		const targets = values(action.target);
		if (!targets.length) return false;
		for (const target of targets) {
			if (typeof target === "string") {
				add(target);
				continue;
			}
			if (!target || Array.isArray(target) || target.httpMethod !== void 0 && target.httpMethod !== "GET") return false;
			const kinds = types(target);
			if (target["@type"] === void 0 ? !Object.hasOwn(target, "urlTemplate") : !kinds.includes("EntryPoint") || kinds.some((t) => ![
				"EntryPoint",
				"Intangible",
				"Thing"
			].includes(t))) return false;
			const fields = ["urlTemplate", "url"].filter((name) => Object.hasOwn(target, name));
			if (!fields.length) return false;
			for (const field of fields) {
				const urls = values(target[field]);
				if (!urls.length) return false;
				for (const url of urls) if (field === "url" && url && typeof url === "object" && Object.keys(url).length === 1) add(url["@id"]);
				else add(url);
			}
		}
		return true;
	}
	function inspectBoardPage(job, html) {
		if (typeof html !== "string" || html.length > 15e5 || !text(job.title) || !text(job.company)) return {};
		const links = /* @__PURE__ */ new Map();
		const team = uxTeamtailorIdentity(job);
		let teamPost, teamAction;
		let conflict = false;
		function add(raw) {
			const url = typeof raw === "string" && !/[{}]/.test(raw) && canonicalEmployerForm(job, raw);
			if (!url || !key(url)) {
				conflict = true;
				return;
			}
			links.set(key(url), url);
		}
		const clean = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(noscript|template|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
		for (const [, tag, body] of clean.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
			if (attr(tag, "type").toLowerCase() !== "application/ld+json") continue;
			try {
				const posts = values(JSON.parse(body)).flatMap((v) => v?.["@graph"] ?? v).filter((p) => types(p).includes("JobPosting"));
				for (const p of posts) {
					if (typeof p.title !== "string" || typeof p.hiringOrganization?.name !== "string" || !same(p.title, job.title) || !same(p.hiringOrganization.name, job.company) || expired(p.validThrough)) return { conflict: true };
					if (team) {
						if (teamPost || !uxMetadata(job) || p.url !== job.url || p.identifier?.value !== team.host + ":" + team.guid || !same(p.identifier.name, job.company) || p.jobLocationType !== "TELECOMMUTE" || !p.validThrough || requiredCountries(p.applicantLocationRequirements)?.length !== 0 || job.postedAt && Date.parse(p.datePosted) !== Date.parse(job.postedAt)) return { conflict: true };
						teamPost = p;
					}
					if (restrictedToUS(p.description)) return { restricted: true };
					if (p.applicationUrl) add(p.applicationUrl);
					for (const action of values(p.potentialAction)) if (types(action).includes("ApplyAction") && !applicationTargets(action, add)) return { conflict: true };
					if (p.url && canonicalEmployerForm(job, p.url)) add(p.url);
				}
			} catch {}
		}
		const content = clean.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
		const { exact, employer: titleNamesEmployer } = listingTitle(job, content);
		if (exact) for (const [, tag, label] of content.matchAll(/<a\b([^>]{1,4096})>([\s\S]{0,3000}?)<\/a>/gi)) {
			if (!/^(?:apply(?:\s+(?:here|now|on|for|to|at|with)\b|\s*[^\w\s]*$)|submit application\b|candidati\b)/i.test(text(label))) continue;
			const employer = attr(tag, "data-company");
			if (team) {
				const href = attr(tag, "href");
				if (!same(employer, job.company) || attr(tag, "data-source") !== "teamtailor" || !attr(tag, "class").split(/\s+/).includes("apply") || teamAction && teamAction !== href || canonicalEmployerForm(job, href) !== href + "/applications/new") return { conflict: true };
				teamAction = href;
			}
			if (employer ? !same(employer, job.company) : !titleNamesEmployer) continue;
			const href = attr(tag, "href");
			if (href && !href.startsWith("#")) add(applyLink(job, href));
		}
		if (team && (!teamPost || !teamAction)) return { conflict: true };
		return conflict || links.size > 1 ? { conflict: true } : { url: links.values().next().value };
	}
	async function read(url, request, timeoutMs, json, throttled) {
		const accept = json === "rss" ? "application/rss+xml" : json ? "application/json" : "text/html";
		const response = await request(url, {
			redirect: "error",
			credentials: "omit",
			referrerPolicy: "no-referrer",
			signal: AbortSignal.timeout(timeoutMs),
			headers: { Accept: accept }
		});
		if (response.status === 429) throttled.add(new URL(url).origin);
		const type = response.headers.get("content-type") || "";
		if (!response.ok || response.redirected || response.url && response.url !== url || type.split(";", 1)[0].trim().toLowerCase() !== accept) return;
		const decoder = new TextDecoder();
		let bytes = 0, body = "";
		for await (const chunk of response.body) {
			bytes += chunk.byteLength;
			if (bytes > 15e5) return;
			body += decoder.decode(chunk, { stream: true });
		}
		return body + decoder.decode();
	}
	function sharedDescription(a, b) {
		const words = (s) => text(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ");
		const source = words(a), employer = " " + words(b).join(" ") + " ";
		let hits = 0;
		for (let i = 0; i + 16 <= source.length; i += 16) {
			const sentence = source.slice(i, i + 16);
			if (new Set(sentence).size >= 10 && employer.includes(" " + sentence.join(" ") + " ") && ++hits === 2) return true;
		}
		return false;
	}
	function fromOffers(job, offers, tenant, now) {
		if (!Array.isArray(offers)) return;
		const matches = offers.filter((v) => same(v?.title, job.title) && same(v.company_name, job.company));
		if (matches.length !== 1) return;
		const offer = matches[0];
		const base = "https://" + tenant + ".recruitee.com/o/" + offer.slug;
		if (offer.status !== "published" || offer.close_at != null && !(Date.parse(offer.close_at) > now) || !offer.remote || offer.hybrid || offer.on_site || offer.careers_url !== base || offer.careers_apply_url !== base + "/c/new" || !sharedDescription(job.description, offer.description)) return;
		if (canonicalEmployerForm(job, offer.careers_apply_url) === offer.careers_apply_url) return offer;
	}
	function corroborateAlert(alert, verified, records, now) {
		if (!publicBoardPage(alert) || !/^linkedin:\d+$/.test(alert.id) || alert.url !== "https://www.linkedin.com/jobs/view/" + alert.id.slice(9) || !Array.isArray(alert.tags) || !alert.tags.includes("LinkedIn job alert") || !/^LinkedIn job alert match: /.test(alert.description) || !/^(?:italy|italia) \(remote\)$/i.test(alert.location) || !italyRemoteEligibility(alert).eligible) return;
		const sameRole = (other) => same(alert.company, other?.company) && same(alert.title, other?.title);
		const matches = verified.filter(({ job }) => sameRole(job));
		if (matches.length !== 1) return;
		const [{ job, offer }] = matches;
		const applyUrl = offer.careers_apply_url;
		const recent = (date) => Date.parse(date) <= now && Date.parse(date) >= now - 12096e5;
		if (!recent(alert.postedAt) || !recent(job.postedAt) || !italyRemoteEligibility(job).eligible || !Number.isSafeInteger(offer.id) || offer.id <= 0 || offer.remote !== true || offer.hybrid !== false || offer.on_site !== false || !/^(italy|italia)$/i.test(offer.country) || typeof offer.description !== "string" || !sharedDescription(job.description, copy(offer.description)) || offer.requirements != null && typeof offer.requirements !== "string" || offer.country_code != null && offer.country_code !== "IT" || offer.published_at != null && !recent(offer.published_at)) return;
		for (const other of records) {
			if (!sameRole(other) && other?.id !== alert.id && other?.id !== job.id) continue;
			if (!availableForDiscovery(other, now) || !sameRole(other) || other.applyUrl && other.applyUrl !== applyUrl || ![job.id, alert.id].includes(other.id) || other.url !== (other.id === job.id ? job.url : alert.url)) return;
		}
		const description = copy([offer.description, offer.requirements].filter(Boolean).join(" "));
		const candidate = {
			...alert,
			applyUrl,
			description
		};
		if (description.length >= 120 && description.length <= 3e4 && !restrictedToUS(description) && italyRemoteEligibility(candidate).eligible && scheduledEmployerUrl(candidate) === applyUrl) return candidate;
	}
	async function careersForm(job, tenant, fetchOnce, now) {
		const host = teamtailorHost(tenant);
		if (!host) return;
		const root = "https://" + host;
		const catalogue = await fetchOnce(root + "/jobs");
		if (!catalogue) return;
		const openings = /* @__PURE__ */ new Map();
		const content = catalogue.replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
		for (const [, tag, label] of content.matchAll(/<a\b([^>]{1,4096})>([\s\S]{0,3000}?)<\/a>/gi)) {
			if (!same(label, job.title)) continue;
			const url = attr(tag, "href");
			if (!url.startsWith(root + "/jobs/") || canonicalEmployerForm(job, url) !== url + "/applications/new") return;
			openings.set(url, url.split("/jobs/")[1].split("-")[0]);
		}
		if (openings.size !== 1) return;
		const [[url, id]] = openings;
		const html = await fetchOnce(url);
		if (!html) return;
		const p = teamtailorPosting(job, url, id, html, now);
		if (p && sharedDescription(job.description, p.description)) return url + "/applications/new";
	}
	function teamtailorPosting(job, url, id, html, now) {
		const root = new URL(url).origin;
		html = withoutHidden(html);
		const posts = [];
		for (const [, tag, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
			if (attr(tag, "type").toLowerCase() !== "application/ld+json") continue;
			for (const entry of [JSON.parse(body)].flat()) for (const post of entry?.["@graph"] ?? [entry]) if (post?.["@type"] === "JobPosting") posts.push(post);
		}
		const [p] = posts;
		if (posts.length !== 1 || !same(p.title, job.title) || !same(p.hiringOrganization?.name, job.company) || p.hiringOrganization.sameAs !== root || p.directApply !== true || String(p.identifier?.value) !== id || p.validThrough && !(Date.parse(p.validThrough) > now) || p.jobLocationType !== "TELECOMMUTE" || typeof p.description !== "string" || restrictedToUS(p.description)) return;
		const form = url + "/applications/new";
		const page = html.replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
		const main = [...page.matchAll(/<main\b([^>]*)>/gi)];
		const frames = [...page.matchAll(/<turbo-frame\b([^>]*)>/gi)].filter((m) => attr(m[1], "id") === "application_form");
		const attribute = "data-careersite--jobs--form-overlay-job-";
		if (main.length !== 1 || attr(main[0][1], attribute + "id-value") !== id || attr(main[0][1], attribute + "application-url-value") !== form || frames.length !== 1 || attr(frames[0][1], "src") !== form) return;
		return p;
	}
	var uxMetadata = (job) => job?.source === "UX Jobs" && job.url?.startsWith("https://jobs.uxjobs.io/jobs/") && (job.description == null || typeof job.description === "string" && (!job.description.trim() || /^Metadata-only listing\./i.test(job.description)));
	var withoutHidden = (s) => s.replace(/<!--[\s\S]*?-->/g, "").replace(/<(noscript|template|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
	var copy = (s) => decode(withoutHidden(s).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
	function requiredCountries(requirements) {
		if (requirements == null) return [];
		const countries = /* @__PURE__ */ new Set();
		const names = new Intl.DisplayNames(["en"], {
			type: "region",
			fallback: "none"
		});
		for (const country of [requirements].flat()) {
			if (country?.["@type"] !== "Country" || typeof country.name !== "string") return;
			const name = country.name.trim();
			if (/^(it|ita|italy|italia)$/i.test(name)) return [];
			if (!/^[A-Z]{2}$/.test(name) || /^(EU|EZ|UN|ZZ)$/.test(name) || !names.of(name)) return;
			countries.add(names.of(name));
		}
		return countries.size ? [...countries] : void 0;
	}
	function jazzPosting(job, url, html, now) {
		const posts = [];
		for (const [, tag, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
			if (attr(tag, "type").toLowerCase() !== "application/ld+json") continue;
			for (const entry of [JSON.parse(body)].flat()) for (const post of entry?.["@graph"] ?? [entry]) if (post?.["@type"] === "JobPosting") posts.push(post);
		}
		const [p] = posts;
		if (posts.length !== 1 || p.url !== url || !same(p.title, job.title) || !same(p.hiringOrganization?.name, job.company) || p.jobLocationType !== "TELECOMMUTE" || p.validThrough && !(Date.parse(p.validThrough) > now)) return {};
		const countries = requiredCountries(p.applicantLocationRequirements);
		if (!countries) return {};
		if (countries.length) return { restriction: "The employer limits applicant locations to " + countries.join(", ") + "." };
		const forms = [...html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").matchAll(/<form\b([^>]+)>/gi)].filter(([, tag]) => attr(tag, "id") === "form_submit_new_resume");
		if (forms.length !== 1 || attr(forms[0][1], "action") !== url || typeof p.description !== "string") return {};
		return { description: copy(p.description) };
	}
	function douPosting(job, url, page) {
		const company = url.split("/vacancies/")[0] + "/";
		if (!listingTitle(job, page).exact || ![...page.matchAll(/<a\b([^>]+)>([\s\S]*?)<\/a>/gi)].some(([, tag, label]) => attr(tag, "href") === company && same(label, job.company))) return {};
		const sections = [...page.matchAll(/<div\b([^>]*)>/gi)].filter(([, tag]) => attr(tag, "class").split(/\s+/).includes("vacancy-section"));
		if (sections.length !== 1 || !/<a\b[^>]*\bid="relogin-link"[^>]*href="#apply"/i.test(page)) return {};
		const section = page.slice(sections[0].index + sections[0][0].length).split(/<\/div>/i, 1)[0];
		if (/<div\b/i.test(section)) return {};
		return { description: copy(section) };
	}
	async function greenhouseEvidence(job, url, fetchOnce, now) {
		const match = /^https:\/\/(?:job-boards|boards)\.greenhouse\.io\/([a-z0-9_-]{2,63})\/jobs\/([1-9]\d{0,12})$/.exec(url);
		if (!match) return {};
		const [, tenant, id] = match;
		const external = tenant + ":" + id;
		if (job.id?.replace(/^scheduled:/, "") !== "UXJobs:" + external || job.externalId != null && job.externalId !== external && job.externalId !== "UXJobs:" + external) return {};
		const raw = await fetchOnce("https://boards-api.greenhouse.io/v1/boards/" + tenant + "/jobs/" + id, true);
		if (!raw) return {};
		const post = JSON.parse(raw);
		if (!post || !Number.isSafeInteger(post.id) || String(post.id) !== id || post.absolute_url !== url || typeof post.title !== "string" || typeof post.company_name !== "string" || !same(post.title, job.title) || !same(post.company_name, job.company) || post.active === false || post.closed || post.isListed === false || post.isRemote === false || post.first_published != null && !(typeof post.first_published === "string" && Date.parse(post.first_published) <= now) || post.application_deadline != null && !(typeof post.application_deadline === "string" && Date.parse(post.application_deadline) > now) || typeof post.content !== "string" || typeof post.location?.name !== "string") return {};
		const description = copy(decode(post.content).replace(/&lt;/gi, "<").replace(/&gt;/gi, ">"));
		if (description.length < 120 || description.length > 3e4) return {};
		if (restrictedToUS(description)) return { restriction: "The posting explicitly requires US residence or US work authorization." };
		const location = post.location.name.trim();
		const place = location.replace(/^remote\s*(?:[-–—,:·]\s*([^()]+)|\(([^()]+)\))$/i, "$1$2").replace(/^([^()]+?)\s*(?:\(\s*remote\s*\)|[-–—,:·]\s*remote)$/i, "$1");
		if (!/^(?:italy|italia|eu|europe|emea|european union|worldwide|global)$/i.test(place) || place === location || !italyRemoteEligibility({
			title: job.title,
			location,
			description,
			remoteScope: "region",
			remoteEvidence: location
		}).eligible) return {};
		return {
			applyUrl: url,
			description
		};
	}
	function teamtailorFeedMatches(xml, job, guid, url) {
		if (!xml || /<!|<\?(?!xml\s)/i.test(xml)) return false;
		const one = (item, field) => {
			const matches = [...item.matchAll(new RegExp("<" + field + ">([^<]*)</" + field + ">", "g"))];
			return matches.length === 1 ? matches[0][1].trim() : void 0;
		};
		const [header] = xml.split("<item>", 1);
		if (!same(one(header, "title"), job.company) || one(header, "link") !== new URL(url).origin + "/jobs") return false;
		const matches = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]).filter((item) => one(item, "guid") === guid || one(item, "link") === url);
		if (matches.length !== 1) return false;
		const [item] = matches;
		return one(item, "guid") === guid && one(item, "link") === url && same(one(item, "title"), job.title) && one(item, "remoteStatus") === "fully" && (!job.postedAt || Date.parse(one(item, "pubDate")) === Date.parse(job.postedAt));
	}
	function teamtailorApplication(html, root, form, id) {
		if (!html) return false;
		const page = withoutHidden(html).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
		const meta = [...page.matchAll(/<meta\b([^>]+)>/gi)].filter(([, tag]) => attr(tag, "property") === "og:url");
		if (meta.length !== 1 || attr(meta[0][1], "content") !== form || /<base\b|\sformaction\s*=/i.test(page)) return false;
		const forms = [...page.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].filter(([, tag]) => attr(tag, "id") === "job-application-form");
		if (forms.length !== 1) return false;
		const [, tag, body] = forms[0];
		if (attr(tag, "method").toLowerCase() !== "post" || attr(tag, "action") !== root + "/applications" || attr(tag, "data-turbo-frame") !== "application_form") return false;
		const inputs = [...body.matchAll(/<input\b([^>]+)>/gi)].map((m) => m[1]);
		const ids = inputs.filter((input) => /^candidate\[job_applications_attributes\]\[\d+\]\[job_id\]$/.test(attr(input, "name")));
		return ids.length === 1 && attr(ids[0], "type") === "hidden" && attr(ids[0], "value") === id && inputs.some((input) => attr(input, "name") === "candidate[email]");
	}
	async function uxTeamtailorEvidence(job, team, form, fetchOnce, now) {
		const root = "https://" + team.host;
		const url = form.replace(/\/applications\/new$/, "");
		const id = /^\/jobs\/([1-9]\d{4,12})-/.exec(url.slice(root.length))?.[1];
		if (!id || !url.startsWith(root + "/jobs/") || form !== url + "/applications/new" || !teamtailorFeedMatches(await fetchOnce(root + "/jobs.rss", "rss"), job, team.guid, url)) return {};
		const html = await fetchOnce(url);
		const p = html && teamtailorPosting(job, url, id, html, now);
		if (!p || !same(p.identifier.name, job.company) || p.url && p.url !== url || job.postedAt && Date.parse(p.datePosted) !== Date.parse(job.postedAt) || !p.applicantLocationRequirements || requiredCountries(p.applicantLocationRequirements)?.length !== 0) return {};
		const description = copy(p.description);
		if (description.length < 120 || description.length > 3e4 || !italyRemoteEligibility({
			...job,
			description
		}).eligible || !teamtailorApplication(await fetchOnce(form), root, form, id)) return {};
		return {
			applyUrl: form,
			description
		};
	}
	async function postingEvidence(job, url, fetchOnce, now) {
		if (!uxMetadata(job) || !url || scheduledEmployerUrl({
			...job,
			applyUrl: url
		}) !== url) return {};
		if (posting(url)?.site === "greenhouse") return greenhouseEvidence(job, url, fetchOnce, now);
		const team = uxTeamtailorIdentity(job);
		if (team) return uxTeamtailorEvidence(job, team, url, fetchOnce, now);
		const dou = /^https:\/\/jobs\.dou\.ua\/companies\/[a-z0-9-]+\/vacancies\/\d+\/$/.test(url);
		const jazz = /^https:\/\/[a-z0-9-]{1,63}\.applytojob\.com\/apply\/[a-zA-Z0-9]{6,32}\/[\w-]+$/.test(url);
		if (!dou && !jazz) return { applyUrl: url };
		const raw = await fetchOnce(url);
		if (!raw) return {};
		const html = withoutHidden(raw);
		const page = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
		const canonical = [...page.matchAll(/<link\b([^>]+)>/gi)].filter(([, tag]) => attr(tag, "rel") === "canonical");
		if (canonical.length !== 1 || attr(canonical[0][1], "href") !== url) return {};
		const { description, restriction } = dou ? douPosting(job, url, page) : jazzPosting(job, url, html, now);
		if (restriction) return { restriction };
		if (!description || description.length < 120 || description.length > 3e4) return {};
		if (restrictedToUS(description)) return { restriction: "The posting explicitly requires US residence or US work authorization." };
		return {
			applyUrl: url,
			description
		};
	}
	async function resolveBoardDestinations(jobs, options = {}) {
		const { fetchImpl = globalThis.fetch, now = Date.now(), timeoutMs = 4500 } = options;
		const result = jobs.slice();
		const candidates = [];
		for (const [i, job] of jobs.entries()) {
			if (!availableForDiscovery(job, now) || job.applyUrl || !job.company || !job.title || /\brise(?:\s*data\s*labs)?\b/i.test(job.company) || posting(job.url) && !publicBoardPage(job) || applicationPortalKey(job.url)) continue;
			candidates.push(i);
		}
		function batch(indices, limit, stride) {
			if (!indices.length || !limit) return [];
			const gcd = (a, b) => b ? gcd(b, a % b) : a;
			if (stride >= indices.length) stride = 1;
			while (stride > 1 && gcd(indices.length, stride) !== 1) stride--;
			const start = Math.floor(now / 36e5) * stride % indices.length;
			return indices.slice(start).concat(indices.slice(0, start)).slice(0, limit);
		}
		const boards = candidates.filter((i) => jobs[i].source !== "LinkedIn alert");
		const priority = boards.filter((i) => options.priority?.has(jobs[i]));
		const others = boards.filter((i) => !options.priority?.has(jobs[i]));
		const slots = Math.min(priority.length, Math.max(16, 32 - others.length));
		const confirmed = batch(priority, slots, slots);
		const remaining = batch(others, 32 - slots, 32 - slots);
		const order = [];
		for (let i = 0; i < Math.max(confirmed.length, remaining.length); i++) {
			if (i < confirmed.length) order.push(confirmed[i]);
			if (i < remaining.length) order.push(remaining[i]);
		}
		const queue = order.values();
		const linkedIn = candidates.filter((i) => jobs[i].source === "LinkedIn alert");
		const verifiedOffers = [];
		const deadline = Date.now() + 2e4;
		const cache = /* @__PURE__ */ new Map();
		const throttled = /* @__PURE__ */ new Set();
		function fetchOnce(url, json = false) {
			if (!cache.has(url) && cache.size < 40 && Date.now() < deadline && !throttled.has(new URL(url).origin)) cache.set(url, read(url, fetchImpl, Math.max(1, Math.min(timeoutMs, deadline - Date.now())), json, throttled).catch(() => void 0));
			return cache.get(url);
		}
		const fallback = [];
		const save = (i, url) => {
			const job = {
				...jobs[i],
				applyUrl: url
			};
			if (url && scheduledEmployerUrl(job)) result[i] = job;
		};
		function restrict(i, remoteEvidence = "The posting explicitly requires US residence or US work authorization.") {
			result[i] = {
				...jobs[i],
				remoteScope: "country",
				remoteEvidence
			};
		}
		async function worker() {
			for (const i of queue) {
				const job = jobs[i];
				try {
					const board = publicBoardPage(job);
					const evidence = inspectPublicListing(job, board ? await fetchOnce(board) : void 0);
					if (evidence.conflict) continue;
					if (evidence.restricted) {
						restrict(i);
						continue;
					}
					if (evidence.url) {
						if (uxMetadata(job)) {
							const { restriction, applyUrl } = await postingEvidence(job, evidence.url, fetchOnce, now);
							if (restriction) restrict(i, restriction);
							else save(i, applyUrl);
						} else save(i, evidence.url);
						continue;
					}
					if (uxTeamtailorIdentity(job)) continue;
					const company = text(job.company).replace(/[ .-]/g, "");
					const host = teamtailorHost(company);
					if (host && !host.endsWith(".teamtailor.com")) {
						const form = await careersForm(job, company, fetchOnce, now);
						if (form) {
							save(i, form);
							continue;
						}
					}
					const tenant = board && /^https:\/\/himalayas\.app\/companies\/([a-z0-9-]{3,63})\//.exec(board)?.[1];
					if (tenant && tenant.replace(/-/g, "") === text(job.company).replace(/[ .-]/g, "")) {
						const raw = await fetchOnce("https://" + tenant + ".recruitee.com/api/offers", true);
						const offers = raw && JSON.parse(raw).offers;
						const offer = offers && fromOffers(job, offers, tenant, now);
						if (offer) {
							save(i, offer.careers_apply_url);
							if (result[i].applyUrl) verifiedOffers.push({
								job,
								offer
							});
							continue;
						}
						if (host?.endsWith(".teamtailor.com") && (!raw || Array.isArray(offers) && !offers.length)) {
							const team = await careersForm(job, tenant, fetchOnce, now);
							if (team) {
								save(i, team);
								continue;
							}
						}
					}
					fallback.push(i);
				} catch {}
			}
		}
		await Promise.all([
			worker(),
			worker(),
			worker()
		]);
		if (fallback.length) {
			fallback.sort((a, b) => a - b);
			(await enrichBoardMatches(fallback.map((i) => jobs[i]), {
				...options,
				existingJobs: [...options.existingJobs ?? [], ...result]
			})).forEach((job, i) => save(fallback[i], job.applyUrl));
		}
		if (verifiedOffers.length && linkedIn.length) {
			const records = [...options.existingJobs ?? [], ...result];
			for (const i of linkedIn) result[i] = corroborateAlert(jobs[i], verifiedOffers, records, now) ?? jobs[i];
		}
		return result;
	}
	exports.applicationBoardKey = applicationBoardKey;
	exports.applicationPortalKey = applicationPortalKey;
	exports.classifyHimalayasRestrictions = classifyHimalayasRestrictions;
	exports.classifyJobicyGeo = classifyJobicyGeo;
	exports.detectRemoteScope = detectRemoteScope;
	exports.enrichLinkedInMatches = enrichLinkedInMatches;
	exports.fetchLinkedInAlertJobs = fetchLinkedInAlertJobs;
	exports.filterLinkedIn = filterLinkedIn;
	exports.inspectBoardPage = inspectBoardPage;
	exports.inspectPublicListing = inspectPublicListing;
	exports.isRelevantTitle = isRelevantTitle;
	exports.italyRemoteEligibility = italyRemoteEligibility;
	exports.linkedInConfigFromEnv = linkedInConfigFromEnv;
	exports.posting = posting;
	exports.resolveBoardDestinations = resolveBoardDestinations;
	exports.scanHimalayas = scanHimalayas;
	exports.scheduledEmployerUrl = scheduledEmployerUrl;
	exports.scoreJob = scoreJob;
	exports.usableScheduledSnapshot = usableScheduledSnapshot;
	exports.vacancyListingUrl = vacancyListingUrl;
	return exports;
})({});

const {fetchLinkedInAlertJobs, linkedInConfigFromEnv} = rules;
export const {resolveBoardDestinations, inspectBoardPage, inspectPublicListing, scheduledEmployerUrl, usableScheduledSnapshot, classifyJobicyGeo, classifyHimalayasRestrictions, detectRemoteScope: detectScope} = rules;
export const relevant = (title = '') => rules.isRelevantTitle(title);
function eligibility(job) {
  const {description = '', location = ''} = job;
  const remoteScope = job.remoteScope ?? detectScope(description, location).scope;
  return rules.italyRemoteEligibility({...job, description, location, remoteScope});
}
export const isItalyEligibleRemote = job => eligibility(job).eligible;

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

// MIN_SCORE / min-score: a non-numeric, NaN or EMPTY value must never filter out every job
// (that would silently publish an empty feed), so it falls back to the default. Note
// Number('') === 0, so an empty string needs the explicit check, not just isFinite.
const DEFAULT_MIN_SCORE = 40;
const minScoreRaw = String(argValue('--min-score', process.env.MIN_SCORE ?? String(DEFAULT_MIN_SCORE))).trim();
const parsedMinScore = Number(minScoreRaw);
const MIN_SCORE = minScoreRaw !== '' && Number.isFinite(parsedMinScore) ? parsedMinScore : DEFAULT_MIN_SCORE;
const OUT_DIR = path.resolve(argValue('--out', 'data'));

const PROFILE = {
  titles: [
    'learning experience designer',
    'instructional designer',
    'learning designer',
    'e-learning designer',
    'elearning designer',
    'curriculum designer',
    'learning architect',
    'digital learning designer',
    'learning content designer',
    'learning solutions partner',
    'learning partner',
    'customer education',
    'enablement',
    'training specialist',
    'educational consultant',
    'ux designer', 'ux/ui designer', 'ui designer', 'product designer', 'ux researcher',
    'interaction designer', 'content designer', 'service designer'
  ],
  keywords: [
    'instructional design',
    'learning experience',
    'addie',
    'sam',
    'curriculum',
    'storyboard',
    'assessment',
    'articulate',
    'storyline',
    'rise 360',
    'captivate',
    'camtasia',
    'h5p',
    'scorm',
    'xapi',
    'lms',
    'moodle',
    'canvas',
    'docebo',
    'figma',
    'adobe xd',
    'photoshop',
    'accessibility',
    'wcag',
    'udl',
    'microlearning',
    'gamification',
    'onboarding',
    'stakeholder',
    'sme',
    'learning analytics',
    'ai',
    'localisation',
    'localization',
    'multilingual',
    'facilitation',
    'adult learning',
    'bloom',
    'kirkpatrick',
    'customer education',
    'compliance training'
  ]
};

const strip = (html = '') =>
  html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

// Keep a single durable, public, role-filtered snapshot for all JobPilot
// clients. A downloaded scanner can also resume from its own output folder.
export async function himalayasSnapshot(options = {}) {
  return rules.scanHimalayas({...options,relevant,strip});
}

export function himalayasJobs(snapshot) {
  return snapshot.jobs.map(item => {
    const restrictions=item.locationRestrictions;
    const geo=classifyHimalayasRestrictions(restrictions);
    return {
      id: 'himalayas:'+item.guid,source:'Himalayas',sourceUrl:'https://himalayas.app',
      title:item.title, company:item.companyName,
      location:restrictions.length ? restrictions.join(', ') : 'Worldwide, remote',
      url:item.applicationLink,
      salary:item.minSalary && item.maxSalary ? (item.currency || 'USD')+' '+item.minSalary+'–'+item.maxSalary : undefined,
      postedAt:item.pubDate ? new Date(item.pubDate*1000).toISOString() : undefined,
      expiresAt:item.expiryDate ? new Date(item.expiryDate*1000).toISOString() : undefined,
      tags:[...item.categories,...item.parentCategories].filter(t=>t.length<=60).slice(0,10),
      description:item.description.slice(0,4000),remoteScope:geo.scope,remoteEvidence:geo.evidence
    };
  });
}
async function himalayas() {
  const local=path.join(OUT_DIR,'himalayas.json');
  const sibling=fileURLToPath(new URL('./himalayas.json',import.meta.url));
  let previous;
  for(const file of [local,sibling]){
    if(!fs.existsSync(file))continue;
    const data=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!previous || Date.parse(data.checkedAt)>Date.parse(previous.checkedAt))previous=data;
  }
  const snapshot=await himalayasSnapshot({previous});
  fs.mkdirSync(OUT_DIR,{recursive:true});
  fs.writeFileSync(local,JSON.stringify(snapshot,null,2)+'\n');
  console.log('Himalayas: %d requests, %d rows checked, %d active relevant jobs, %s',
    snapshot.requests,snapshot.received,snapshot.jobs.length,snapshot.status);
  const jobs=himalayasJobs(snapshot);
  const message=snapshot.status==='ok' ? undefined :
    snapshot.reason==='rate-limit' ? 'Rate limited until '+snapshot.retryAt+'. Retained unexpired listings.' :
    'Incomplete response. Retained unexpired listings.';
  return {jobs,message};
}

// The digest has no access to the user's Firestore profile (PII never leaves
// the app), so it scores against this domain profile: target titles plus the
// LXD/ID keyword set as skills. Same engine, same formula as the app.
export const DIGEST_PROFILE = {
  summary: '',
  headline: 'Learning Experience Designer',
  skills: PROFILE.keywords,
  tools: [],
  languages: [],
  targetTitles: PROFILE.titles,
  experiences: []
};

export function scoreJob(job, profile = DIGEST_PROFILE, settings = {}) {
  const { total: score, verdict, matchedKeywords, missingKeywords } = rules.scoreJob(job, profile, settings);
  return { score, verdict, matchedKeywords, missingKeywords };
}

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(18_000), headers: { Accept: 'application/json', 'User-Agent': 'GMP-JobPilot/1.0' } });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.json();
}

async function getText(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(18_000), headers: { Accept: 'application/rss+xml, application/xml, text/xml', 'User-Agent': 'GMP-JobPilot/1.0' } });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.text();
}

const xmlValue = (xml, tag) => {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return strip((match?.[1] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
};

async function remotive() {
  const terms = ['instructional designer', 'learning experience designer', 'learning designer', 'e-learning designer'];
  const jobs = [];
  for (const term of terms) {
    const data = await getJson(`https://remotive.com/api/remote-jobs?search=${encodeURIComponent(term)}&limit=40`);
    for (const item of data.jobs ?? []) {
      if (!relevant(item.title)) continue;
      const description = strip(item.description);
      const scope = detectScope(description, item.candidate_required_location);
      jobs.push({
        id: `remotive:${item.id}`,
        source: 'Remotive',
        sourceUrl: 'https://remotive.com/',
        title: item.title,
        company: item.company_name,
        location: item.candidate_required_location || 'Remote',
        url: item.url,
        salary: item.salary || undefined,
        postedAt: item.publication_date,
        tags: item.tags ?? [],
        description: description.slice(0, 4000),
        remoteScope: scope.scope,
        remoteEvidence: scope.evidence
      });
    }
  }
  return jobs;
}

export async function jobicy() {
  const urls = [
    'https://jobicy.com/api/jobs?count=50&industry=education',
    'https://jobicy.com/api/jobs?count=50&tag=instructional%20design',
    'https://jobicy.com/api/jobs?count=50&tag=learning%20design'
  ];
  const jobs = new Map();
  for (const url of urls) {
    const data = await getJson(url);
    for (const item of data.jobs ?? []) {
      if (item.expiryDate && new Date(item.expiryDate).getTime() <= Date.now()) continue;
      let safeUrl;
      try {
        const parsed = new URL(item.url);
        if (parsed.protocol !== 'https:') continue;
        safeUrl = parsed.toString();
      } catch { continue; }
      if (!relevant(item.jobTitle)) continue;
      const description = strip(item.jobDescription);
      const scope = classifyJobicyGeo(item.jobGeo, description);
      const jobTypes = Array.isArray(item.jobType) ? item.jobType : item.jobType ? [item.jobType] : [];
      jobs.set(String(item.id || safeUrl), {
        id: `jobicy:${item.id}`,
        source: 'Jobicy',
        sourceUrl: 'https://jobicy.com',
        title: item.jobTitle,
        company: item.companyName,
        location: item.jobGeo || 'Remote',
        url: safeUrl,
        companyLogo: item.companyLogo,
        salary: item.annualSalaryMin && item.annualSalaryMax ? `${item.salaryCurrency ?? ''} ${item.annualSalaryMin}–${item.annualSalaryMax}`.trim() : undefined,
        postedAt: item.pubDate,
        employmentType: jobTypes.join(', ') || undefined,
        tags: [...(item.jobIndustry ?? []), ...jobTypes].filter(Boolean),
        description: description.slice(0, 4000),
        remoteScope: scope.scope,
        remoteEvidence: scope.evidence
      });
    }
  }
  return [...jobs.values()];
}

async function relaySource(path, source) {
  const base = String(process.env.JOBPILOT_RELAY_URL || 'https://jobpilot-relay.cyclicgmp.workers.dev').replace(/\/+$/, '');
  const terms = path === 'uxjobs' ? '' : '?terms=' + encodeURIComponent('instructional designer,learning experience designer,learning designer,ux designer,product designer');
  const data = await getJson(base + '/api/relay/' + path + terms);
  if (data.status && data.status !== 'live') throw new Error(source + ': ' + data.status);
  return (data.jobs ?? []).map((item) => ({
    ...item,
    source,
    sourceUrl: item.sourceUrl || undefined,
    remoteScope: item.remoteScope || 'unknown',
    remoteEvidence: item.remoteEvidence || ''
  }));
}

async function elearningIndustry() { return relaySource('elearning-industry', 'eLearning Industry'); }
async function aquent() { return relaySource('aquent', 'Aquent'); }
async function teamed() { return relaySource('teamed', 'Teamed for Learning'); }
async function lxdGuild() { return relaySource('lxd-guild', 'LXD Guild'); }
async function workingNomads() { return relaySource('working-nomads', 'Working Nomads'); }
async function uxjobs() { return relaySource('uxjobs', 'UX Jobs'); }

async function remoteok() {
  const data = await getJson('https://remoteok.com/api');
  return (data ?? []).flatMap((item) => {
    if (!item.position || !item.company || !item.description || !relevant(item.position)) return [];
    const description = strip(item.description);
    const scope = detectScope(description, item.location);
    return [{ id: `remoteok:${item.id}`, source: 'Remote OK', sourceUrl: 'https://remoteok.com/', title: item.position, company: item.company,
      location: item.location || 'Remote', url: item.apply_url || item.url || `https://remoteok.com/remote-jobs/${item.slug ?? item.id}`,
      postedAt: item.date, tags: item.tags ?? [], description: description.slice(0, 4000), remoteScope: scope.scope, remoteEvidence: scope.evidence }];
  });
}

async function weworkremotely() {
  const xml = await getText('https://weworkremotely.com/categories/remote-design-jobs.rss');
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].flatMap(([, item], index) => {
    const title = xmlValue(item, 'title'); const description = xmlValue(item, 'description'); const url = xmlValue(item, 'link');
    if (!title || !description || !url || !relevant(title)) return [];
    const location = xmlValue(item, 'region') || 'Remote'; const scope = detectScope(description, location);
    return [{ id: `wwr:${url || index}`, source: 'We Work Remotely', sourceUrl: 'https://weworkremotely.com/categories/remote-design-jobs', title, company: title.split(':')[0] || 'We Work Remotely listing',
      location, url, postedAt: xmlValue(item, 'pubDate'), tags: [xmlValue(item, 'category'), xmlValue(item, 'skills')].filter(Boolean),
      description: description.slice(0, 4000), remoteScope: scope.scope, remoteEvidence: scope.evidence }];
  });
}

async function arbeitnow() {
  const data = await getJson('https://www.arbeitnow.com/api/job-board-api');
  const jobs = [];
  for (const item of data.data ?? []) {
    if (!item.remote || !relevant(item.title)) continue;
    const description = strip(item.description);
    const scope = detectScope(description, item.location);
    jobs.push({
      id: `arbeitnow:${item.slug}`,
      source: 'Arbeitnow',
      sourceUrl: 'https://www.arbeitnow.com/',
      title: item.title,
      company: item.company_name,
      location: item.location || 'Europe',
      url: item.url,
      postedAt: item.created_at ? new Date(item.created_at * 1000).toISOString() : undefined,
      tags: item.tags ?? [],
      description: description.slice(0, 4000),
      remoteScope: scope.scope,
      remoteEvidence: scope.evidence
    });
  }
  return jobs;
}

export function linkedinMatches(jobs, minScore = DEFAULT_MIN_SCORE) {
  return rules.filterLinkedIn(jobs, minScore, { detectScope, isItalyEligibleRemote, isUnknownRemoteCandidate, relevant, scoreJob });
}

export async function linkedInFeedJobs(rawJobs, existingJobs, minScore = DEFAULT_MIN_SCORE, fetchImpl = fetch) {
  const matches = linkedinMatches(rawJobs, minScore);
  const enriched = await rules.enrichLinkedInMatches(matches, { existingJobs, detectScope, fetchImpl });
  return enriched.map(job => {
    if (!job.applyUrl) return job;
    // Open the actual Ashby application. The stable posting identity omits this suffix.
    const applyUrl = job.applyUrl.replace(/^(https:\/\/jobs\.ashbyhq\.com\/[\w.-]+\/[\w-]+)\/?$/, '$1/application');
    return { ...job, applyUrl };
  });
}

// Exact requisitions, not employer/title pairs, identify vacancies. Unknown
// portals may use a query or a fragment as their only vacancy selector.
function vacancyKey(job) {
  const raw = scheduledEmployerUrl(job) ?? job.url;
  const known = rules.posting(raw)?.key ?? rules.applicationPortalKey(raw) ?? rules.applicationBoardKey(raw);
  if (known) return known;
  try {
    const url = new URL(raw);
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_(?:source|medium|campaign|content|term)$/i.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch { return job; }
}

function expired(job, now) {
  return [job.expiresAt,job.curatedExpiresAt].some(value => value != null && !(Date.parse(value) > now));
}

export function dedupe(jobs, now = Date.now()) {
  const unique = new Map();
  for (const job of jobs) {
    const key = vacancyKey(job);
    const previous = unique.get(key);
    if (!previous) { unique.set(key,job); continue; }
    // A cached closed listing must not mask a current open copy. Among
    // conflicting live copies, retain express restrictions over vague labels.
    const rank = item => {
      if (item.active === false || expired(item,now)) return 0;
      const decision = eligibility(item);
      if (!decision.eligible && decision.reason !== 'unknown: remote geography not stated') return 4;
      return decision.eligible ? (scheduledEmployerUrl(item) ? 3 : 2) : 1;
    };
    const currentRank = rank(job), previousRank = rank(previous);
    if (currentRank > previousRank) { unique.set(key,job); continue; }
    // Both records already point at the same verified employer requisition.
    // Keep an eligible alert's canonical link and Easy Apply label when the
    // full employer copy is available. Never discard an expiry or restriction.
    if (currentRank !== 3 || previousRank !== 3 || previous.source === job.source ||
        ![job,previous].some(j => j.source === 'LinkedIn alert') ||
        !['company','title'].every(k => typeof job[k] === 'string' && typeof previous[k] === 'string' &&
          job[k].trim() && job[k].trim().toLowerCase() === previous[k].trim().toLowerCase())) continue;
    const [alert,board] = job.source === 'LinkedIn alert' ? [job,previous] : [previous,job];
    const substantive = typeof alert.description === 'string' && alert.description.trim().length >= 120 &&
      !/metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(alert.description);
    unique.set(key,substantive && !board.expiresAt && !board.curatedExpiresAt ? alert : board);
  }
  return [...unique.values()];
}

// Counts start at the records returned by each adapter. Visibility here means
// published candidates, before any private workspace status or search preferences.
export async function reconcileScan(jobs, { minScore = MIN_SCORE, now = Date.now(), resolve = resolveBoardDestinations } = {}) {
  const exclusions = {};
  const exclude = (reason, count = 1) => {
    if (count) exclusions[reason] = (exclusions[reason] ?? 0) + count;
  };
  const valid = jobs.filter(job => ['title','company','description','url'].every(field =>
    typeof job?.[field] === 'string' && job[field].trim()));
  exclude('invalid record',jobs.length - valid.length);
  const unique = dedupe(valid,now);
  exclude('duplicate listing',valid.length - unique.length);
  const counts = { raw:jobs.length, unique:unique.length, open:0, eligible:0, unknown:0, relevant:0, unknownRelevant:0 };
  const confirmed = [], unknown = [];
  for (const job of unique) {
    if (job.active === false) { exclude('closed'); continue; }
    if (expired(job,now)) { exclude('expired'); continue; }
    counts.open++;
    const decision = eligibility(job);
    if (!decision.eligible && decision.reason !== 'unknown: remote geography not stated') {
      exclude(decision.reason); continue;
    }
    if (decision.eligible) counts.eligible++; else counts.unknown++;
    if (!relevant(job.title)) { exclude('role outside target families'); continue; }
    if (decision.eligible) counts.relevant++; else counts.unknownRelevant++;
    const scored = { ...job, ...scoreJob(job) };
    if (scored.score < minScore) { exclude('below score floor'); continue; }
    (decision.eligible ? confirmed : unknown).push(scored);
  }
  const byScore = (a,b) => b.score - a.score;
  const selected = [...confirmed.sort(byScore), ...unknown.sort(byScore)];
  // A full listing may reveal an explicit restriction hidden by a short
  // alert. It can only narrow eligibility, never promote a rejected job.
  let resolved;
  try { resolved = await resolve(selected,{ detectScope, existingJobs:jobs, now, priority:new Set(confirmed) }); }
  catch { resolved = selected; console.warn('Employer lookup incomplete. Retained original listings.'); }
  const restrictedJobs = resolved.filter(job => job.remoteScope === 'country');
  const publishable = resolved.filter((job,i) => {
    if (!(i < confirmed.length ? isItalyEligibleRemote(job) : isUnknownRemoteCandidate(job))) {
      exclude('employer restriction'); return false;
    }
    if (!rules.vacancyListingUrl(scheduledEmployerUrl(job) ?? job.url)) {
      exclude('not a vacancy link'); return false;
    }
    return true;
  });
  // Employer discovery can prove that previously distinct board URLs point
  // at one requisition. Never collapse other jobs merely sharing that title.
  const published = dedupe(publishable,now);
  exclude('same employer requisition',publishable.length - published.length);
  const scored = published.filter(isItalyEligibleRemote);
  const scoredUnknown = published.filter(isUnknownRemoteCandidate);
  return { scored, scoredUnknown, restrictedJobs,
    counts:{ ...counts, visible:scored.length, visibleUnknown:scoredUnknown.length, exclusions } };
}

function digest(jobs, errors) {
  const lines = [
    '# GMP JobPilot — job digest',
    '',
    'Generated ' + new Date().toUTCString() + '. ' + jobs.length + ' Italy-eligible roles above score ' + MIN_SCORE + '.',
    '',
    '| Score | Role | Company | Source | Scope | Posted | Link |',
    '| --- | --- | --- | --- | --- | --- | --- |'
  ];
  for (const job of jobs.slice(0, 40)) {
    const source = job.sourceUrl
      ? (job.source === 'UX Jobs' ? '[Sourced by UX Jobs](' + job.sourceUrl + ')' : '[' + job.source + '](' + job.sourceUrl + ')')
      : job.source;
    lines.push('| ' + job.score + ' | ' + job.title.replace(/\|/g, '/') + ' | ' + job.company.replace(/\|/g, '/') + ' | ' + source + ' | ' + job.remoteScope + ' | ' + (job.postedAt?.slice(0, 10) ?? '—') + ' | [open](' + job.url + ') |');
  }
  if (errors.length) lines.push('', '## Source errors', '', ...errors.map((error) => '- ' + error));
  lines.push('', '_Generated by public/automation/scan.mjs. Job data belongs to the source boards; links point to the original postings._', '');
  return lines.join('\n');
}

export function sourceVisibleCount(sourceName, jobs) {
  return jobs.filter((job) =>
    sourceName === 'Curated verified listings'
      ? Boolean(job.curatedVerifiedAt)
      : job.source === sourceName
  ).length;
}

export function isUnknownRemoteCandidate(job) {
  return job?.active !== false && eligibility(job).reason === 'unknown: remote geography not stated';
}

export async function curatedListings(now = Date.now()) {
  const file = path.resolve('public/automation/curated-jobs.json');
  if (!fs.existsSync(file)) return [];
  const entries = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(entries)) throw new Error('curated-jobs.json must contain an array');
  return entries.flatMap((entry) => {
    if (entry?.status !== 'open' || !entry?.verifiedAt || !entry?.expiresAt) return [];
    const verifiedAt = Date.parse(entry.verifiedAt);
    const expiresAt = Date.parse(entry.expiresAt);
    if (!Number.isFinite(verifiedAt) || !Number.isFinite(expiresAt) || verifiedAt > now || expiresAt <= now) return [];
    const job = entry.job;
    if (!job?.title || !job?.company || !job?.description || !job?.url || !job?.location) return [];
    try {
      const url = new URL(job.url);
      if (url.protocol !== 'https:') return [];
    } catch { return []; }
    if (!['worldwide', 'region', 'country', 'onsite', 'unknown'].includes(job.remoteScope)) return [];
    return [{
      ...job,
      id: job.id || `curated:${entry.id}`,
      source: job.source || 'Curated employer listings',
      tags: Array.isArray(job.tags) ? job.tags : [],
      active: true,
      remoteEvidence: job.remoteEvidence || 'Manually verified listing; see source URL.',
      curatedVerifiedAt: entry.verifiedAt,
      curatedExpiresAt: entry.expiresAt
    }];
  });
}

async function main() {
  const errors = [];
  const tasks = [
    { name: 'Curated verified listings', run: curatedListings },
    { name: 'Remotive', run: remotive },
    { name: 'Jobicy', run: jobicy },
    { name: 'Arbeitnow', run: arbeitnow },
    { name: 'Remote OK', run: remoteok },
    { name: 'We Work Remotely', run: weworkremotely },
    { name: 'Himalayas', run: himalayas },
    { name: 'eLearning Industry', run: elearningIndustry },
    { name: 'Aquent', run: aquent },
    { name: 'Teamed for Learning', run: teamed },
    { name: 'LXD Guild', run: lxdGuild },
    { name: 'Working Nomads', run: workingNomads },
    { name: 'UX Jobs', run: uxjobs }
  ];
  const sourceResults = await Promise.all(tasks.map(async (task) => {
    try {
      const result=await task.run();
      if(Array.isArray(result))return { name: task.name, status: 'ok', jobs: result };
      const {jobs,message}=result;
      if(message)errors.push(task.name+': '+message);
      return {name:task.name,status:message?'error':'ok',message,jobs};
    } catch (error) {
      const message = error?.message ?? String(error);
      errors.push(task.name + ': ' + message);
      return { name: task.name, status: 'error', message, jobs: [] };
    }
  }));
  const jobs = sourceResults.flatMap((result) => result.jobs);

  // Optional: LinkedIn job-alert emails from Gmail. A failure never blocks other sources.
  let linkedInHealth = null;
  const linkedInConfig = linkedInConfigFromEnv(process.env);
  if (linkedInConfig) {
    try {
      const result = await fetchLinkedInAlertJobs(linkedInConfig);
      const linkedIn = await linkedInFeedJobs(result.jobs, jobs, MIN_SCORE);
      jobs.push(...linkedIn);
      console.log('LinkedIn candidates: %d, verified employer links: %d', linkedIn.length, linkedIn.filter(j => j.applyUrl).length);
      console.log('LinkedIn alerts: ' + result.stats.messages + ' emails -> ' + result.stats.entries + ' unique jobs.');
      linkedInHealth = { name: 'LinkedIn alert', status: 'ok', emails: result.stats.messages, entries: result.stats.entries };
    } catch (error) {
      const message = error?.message ?? String(error);
      errors.push('LinkedIn alerts: ' + message);
      linkedInHealth = { name: 'LinkedIn alert', status: 'error', message };
    }
  }

  const { scored, scoredUnknown, restrictedJobs, counts } = await reconcileScan(jobs);
  const published = [...scored, ...scoredUnknown];
  console.log('Verified application links: %d of %d', published.filter(j => j.applyUrl).length, published.length);
  const reconciliation = JSON.stringify({ ...counts, sourceErrors: errors.length });
  console.log('Adapter records to published feed:', reconciliation);

  const sourceHealth = sourceResults.map((result) => ({
    name: result.name,
    status: result.status,
    count: result.jobs.length,
    visibleCount: sourceVisibleCount(result.name, scored),
    unknownRemoteCount: sourceVisibleCount(result.name, scoredUnknown),
    ...(result.message ? { message: result.message } : {})
  }));
  if (linkedInHealth) {
    sourceHealth.unshift({
      ...linkedInHealth,
      count: linkedInHealth.entries ?? 0,
      visibleCount: scored.filter((job) => job.source === linkedInHealth.name).length,
      unknownRemoteCount: scoredUnknown.filter((job) => job.source === linkedInHealth.name).length
    });
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'jobs.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    minScore: MIN_SCORE,
    sourceErrorCount: errors.length,
    sourceErrors: errors,
    fetched: jobs.length,
    eligible: counts.relevant,
    unknownRemoteCandidates: counts.unknownRelevant,
    unknownRemoteCount: scoredUnknown.length,
    count: scored.length,
    sources: sourceHealth,
    jobs: scored,
    ...(restrictedJobs.length ? { restrictedJobs } : {}),
    unknownRemoteJobs: scoredUnknown
  }, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'digest.md'), digest(scored, errors));

  console.log('Scanned ' + jobs.length + ' roles; ' + scored.length + ' confirmed Italy-eligible roles; ' + scoredUnknown.length + ' remote roles with unknown country eligibility; score floor ' + MIN_SCORE + '.');
  if (errors.length) console.error('Errors:\n' + errors.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const unknownSummary = `

### Remote roles with unknown applicant-country eligibility
${scoredUnknown.length} scored listings retained separately; these are not confirmed Italy-eligible and the app's include-unknown preference controls visibility.
`;
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, digest(scored, errors) + unknownSummary + '\n### Adapter records to published feed\n\n    ' + reconciliation + '\n');
  }
}

// Run the scan only when this file is the entry point, so tests can import
// scoreJob without triggering network fetches.
const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
