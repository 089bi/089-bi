(() => {
  "use strict";

  const $ = selector => document.querySelector(selector);
  const taipei = "Asia/Taipei";
  const dateKey = new Intl.DateTimeFormat("en-CA", {timeZone: taipei, year: "numeric", month: "2-digit", day: "2-digit"});
  const dayName = new Intl.DateTimeFormat("zh-TW", {timeZone: taipei, weekday: "short"});
  const hourMinute = new Intl.DateTimeFormat("en-GB", {timeZone: taipei, hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
  const shortTime = timestamp => `${dateKey.format(timestamp).slice(5).replace("-", "/")} ${hourMinute.format(timestamp)}`;
  const probability = p => Number.isFinite(p) ? `${(p * 100).toFixed(1)}%` : "—";
  const signed = number => `${number > 0 ? "+" : ""}${number.toFixed(1)}`;
  const winLabels = nba => nba ? ["主勝", "客勝"] : ["主勝", "和局", "客勝"];
  const sideNames = {home: "主勝", away: "客勝", draw: "和局", over: "大分", under: "小分"};
  const day = 86_400_000;
  const upcoming = "upcoming";
  const service = "https://radar-access-089bi.deepkumquat6.chatgpt.site/v1/";
  const storageKey = "089-bi:pass:v1";
  let report, access = null, featured = "", grant = "", generation = 0, lastRefresh = 0, shownDay = "";
  let baseTime = Date.now(), baseTick = performance.now(), baseWall = baseTime;
  const serverNow = () => baseTime + Math.max(0,performance.now()-baseTick,Date.now()-baseWall);
  const member = () => access !== null && access.expires > serverNow();
  const allowed = id => member() || (!access && Boolean(featured) && id === featured && dateKey.format(serverNow())===shownDay);
  try { grant = sessionStorage.getItem(storageKey) || ""; } catch {}
  const mobileLayout = window.matchMedia("(max-width: 760px)");
  const refreshInterval = 120_000;
  let filter = "all";
  let selected = "";
  let selectedDate = upcoming;
  let detailOrigin = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function reportIsValid(data) {
    return data?.version === 1 && typeof data.date === "string" && Number.isFinite(data.updated) &&
      Number.isFinite(data.from) && Number.isFinite(data.to) && Array.isArray(data.groups) &&
      data.groups.every(group => typeof group.key === "string" && Array.isArray(group.rows));
  }

  function showNotice(message) {
    const field = $("#stale");
    field.textContent = message;
    field.hidden = !message;
  }

  function showReportCaption() {
    $("#report-date").textContent = `${report.date.replaceAll("-", ".")} ${dayName.format(report.from)}`;
    $("#report-window").textContent = report.calendarTo ?
      `賽程 ${dateKey.format(report.calendarFrom).slice(5).replace("-", "/")} 至 ${dateKey.format(report.calendarTo - 1).slice(5).replace("-", "/")}` :
      `${shortTime(report.from)} 至 ${shortTime(report.to)}`;
    $("#updated").textContent = `資料整理 ${report.date === dateKey.format(report.updated) ? shortTime(report.updated) :
      `${dateKey.format(report.updated)} ${hourMinute.format(report.updated)}`}`;
    const currentDate = dateKey.format(Date.now() - 16 * 3_600_000);
    showNotice(report.date < currentDate ? `目前顯示 ${report.date} 的最近一份報告。` : "");
  }

  function leagueTag(group) {
    return el("span", `league-tag ${group.key}`, group.name);
  }

  function teamLabel({name, original}, away) {
    const team = el("div", `team${away ? " away" : ""}`);
    const tokens = (original ?? name).match(/[\p{L}\d]+/gu) ?? [];
    const letters = tokens.length < 2 ? (tokens[0] ?? "").slice(0, 3) :
      tokens.slice(0, 3).map(word => word[0]).join("");
    const badge = el("span", "team-badge", letters.toUpperCase());
    badge.setAttribute("aria-hidden", "true");
    const label = el("span", "team-name", name);
    if (original && name !== original) label.title = original;
    team.append(badge, label);
    return team;
  }

  function fixtureStatus(row) {
    if (row.status === "completed") return "完賽";
    if (row.status === "live") return "擷取時進行中";
    if (row.status === "postponed") return "延期";
    if (row.status === "canceled") return "取消";
    if (row.status === "tbd") return row.timeKnown ? "對戰安排待定" : "時間待定";
    return row.time <= Date.now() ? "已到開賽時間" : "未開賽";
  }

  function kickoffText(row) {
    return row.timeKnown === false ? dateKey.format(row.time).slice(5).replace("-", "/") : shortTime(row.time);
  }

  function winBar(values) {
    const root = el("div", "probability");
    const labels = el("div", "prob-labels");
    const segments = el("div", "segments");
    segments.setAttribute("aria-hidden", "true");
    values.forEach((value, index) => {
      const label = el("span", "", winLabels(values.length === 2)[index]);
      label.append(el("strong", "", probability(value)));
      labels.append(label);
      const segment = el("span", index === 0 ? "" : (index === values.length - 1 ? "away-segment" : "middle"));
      segment.style.flexGrow = String(Math.max(0, value));
      segments.append(segment);
    });
    root.append(labels, segments);
    return root;
  }

  function detailWin(row, group, scope) {
    const section = el("section", "detail-win");
    const title = el("h4", "", "本場預測勝率");
    title.id = scope + "-win-title";
    section.setAttribute("aria-labelledby", title.id);
    section.append(title);

    const nba = group.key === "nba";
    const labels = winLabels(nba);
    const values = row.estimate?.win ?? row.evaluation?.win;
    if (!Array.isArray(values) || values.length !== labels.length || !values.every(Number.isFinite)) {
      const message = row.status === "completed" || row.status === "live" || row.time <= Date.now() ?
        "本場沒有留存賽前勝率。" : "本場尚未有預測勝率。";
      section.append(el("p", "detail-win-empty", message));
      return section;
    }

    const outcomes = el("div", `detail-win-outcomes${nba ? "" : " with-draw"}`);
    const names = nba ? [row.home.name, row.away.name] : [row.home.name, null, row.away.name];
    const sides = nba ? ["home", "away"] : ["home", "draw", "away"];
    labels.forEach((label, index) => {
      const outcome = el("div", `detail-win-outcome ${sides[index]}`);
      outcome.append(el("span", "detail-win-label", label));
      if (names[index]) outcome.append(el("span", "detail-win-team", names[index]));
      outcome.append(el("strong", "", probability(values[index])));
      outcomes.append(outcome);
    });
    section.append(outcomes);
    return section;
  }

  function isActiveMatch(id) {
    return id === selected && (!mobileLayout.matches || detailOrigin !== null);
  }

  function markActiveMatch() {
    for (const button of $("#matches").querySelectorAll(".match")) {
      if (button.disabled) continue;
      const active = isActiveMatch(button.dataset.id);
      button.classList.toggle("selected", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  function returnToMatches() {
    if (!detailOrigin) return;
    const {id, top, scrollY} = detailOrigin;
    detailOrigin = null;
    renderDetail();
    markActiveMatch();
    const trigger = [...$("#matches").querySelectorAll(".match")].find(card => card.dataset.id === id);
    if (trigger) trigger.focus({preventScroll: true});
    else $("#fixture-date").focus({preventScroll: true});
    window.scrollTo({top: trigger ? window.scrollY + trigger.getBoundingClientRect().top - top : scrollY,
      behavior: "instant"});
  }

  function selectMatch(id, card) {
    if (mobileLayout.matches && detailOrigin?.id === id) {
      returnToMatches();
      return;
    }
    const item = visibleMatches().find(match => match.id === id);
    if (!item || !allowed(id)) return;
    selected = id;
    if (mobileLayout.matches) {
      detailOrigin = {id, top: card.getBoundingClientRect().top, scrollY: window.scrollY};
    }
    markActiveMatch();
    renderDetail(item);
    if (mobileLayout.matches) {
      const detail = $("#detail");
      detail.querySelector(".detail-return").focus({preventScroll: true});
      detail.scrollIntoView({block: "start", behavior: "instant"});
    }
  }

  function matchCard({row, group, id, picks}) {
    const active = isActiveMatch(id);
    const card = el("button", `match${active ? " selected" : ""}`);
    card.type = "button";
    card.dataset.id = id;
    card.setAttribute("aria-pressed", String(active));
    card.setAttribute("aria-controls", "detail");
    const header = el("div", "match-header");
    header.append(leagueTag(group), el("time", "kickoff", kickoffText(row)));
    const teams = el("div", "teams");
    teams.append(teamLabel(row.home, false), el("span", "versus", row.observedScore?.join("–") ?? "VS"), teamLabel(row.away, true));
    card.append(header, teams);
    if (!allowed(id)) {
      card.disabled = true;
      card.classList.add("locked");
      card.removeAttribute("aria-controls");
      card.removeAttribute("aria-pressed");
      const label = el("span","locked-caption");
      label.append(el("i","padlock"),document.createTextNode("會員限定分析"));
      card.append(label);
      return card;
    }
    if (row.estimate) {
      card.append(winBar(row.estimate.win));
    } else {
      const text = row.evaluation?.status === "settled" ? "完賽・已核對預測" : row.status === "scheduled" && row.time > Date.now() ?
        (row.time < (report.forecastThrough ?? report.to) ? "預測資料不足" : "賽程已公布") : fixtureStatus(row);
      card.append(el("span", "match-state", text));
    }
    if (picks?.length) {
      card.classList.add("featured-match");
      for (const {label,p,source} of picks) {
        const info=el("span","featured-line");
        info.append(el("span","",label),el("small","",source),el("strong","",probability(p)));
        card.append(info);
      }
    }
    card.addEventListener("click", () => selectMatch(id, card));
    return card;
  }

  function metric(label, value, note, highlight) {
    const item = el("div", "metric");
    item.append(el("span", "", label), el("strong", highlight ? "highlight" : "", value), el("small", "", note));
    return item;
  }

  function evidence(label, summary, content) {
    const section = el("details", "evidence");
    const title = el("summary", "", label);
    if (summary) title.append(el("span", "", summary));
    section.append(title, ...content);
    return section;
  }

  function notes(items) {
    return items.filter(Boolean).map(value => el("p", "", value));
  }

  function list(items, format) {
    const root = el("ul");
    for (const item of items) root.append(format(item));
    return root;
  }

  const minimumBookmakers = 3;
  const multipleBooks = market => market?.method === "multi-book" &&
    (market.winBooks >= minimumBookmakers || market.total?.books >= minimumBookmakers);

  function marketEvidence(row) {
    const {market, move, estimate} = row;
    if (!multipleBooks(market)) {
      const {win, total} = row.coverage ?? {win: 0, total: 0};
      return evidence("多莊家盤口", "資料不足", notes([
        `勝負盤 ${win} 家，大小同線最多 ${total} 家。每個市場至少需要 ${minimumBookmakers} 家有效報價。`,
        "此場顯示統計模型的估計。",
      ]));
    }
    const labels = winLabels(estimate.win.length === 2);
    const messages = [market.h2h ? `去水後機率：${market.h2h.map((value, i) =>
      `${labels[i]} ${probability(value)}`).join("、")}。` : "勝負盤未達最低報價家數。"];
    messages.push(`來源 ${market.source}${market.sourceTime ? `・報價時間 ${shortTime(market.sourceTime)}` : ""}。`);
    if (market.winBookmakers?.length) messages.push(`勝負盤 ${market.winBooks} 家：${market.winBookmakers.join("、")}。`);
    if (market.total) messages.push(`大小 ${market.total.line} 共 ${market.total.books} 家，大分去水機率 ${probability(market.total.over)}。`);
    else messages.push("大小盤未達同一條盤線 3 家的門檻。");
    if (market.total?.bookmakers?.length) messages.push(`大小盤：${market.total.bookmakers.join("、")}。`);
    if (move?.h2h) messages.push(`相較 ${shortTime(move.time)} 同一批 ${move.winBooks} 家勝負盤，${move.h2h.map((value, i) =>
      `${labels[i]} ${signed(value * 100)} 個百分點`).join("、")}。`);
    if (!move?.totalLine && move?.line != null) messages.push(`相較 ${shortTime(move.time)}，大小盤線 ${signed(move.line)}。`);
    if (move?.totalOver != null) {
      const coverage = move.totalOverBooks ? `同一批 ${move.totalOverBooks} 家` : "同一批莊家";
      messages.push(`相較 ${shortTime(move.totalOverTime ?? move.time)} ${coverage}的 ${move.totalOverLine} 同線報價，大分去水機率 ${signed(move.totalOver * 100)} 個百分點。`);
    }
    if (!move) messages.push("尚無符合家數的較早快照可比較。");
    return evidence("多莊家盤口", [market.h2h ? `勝負 ${market.winBooks} 家` : "", market.total ?
      `大小 ${market.total.books} 家` : ""].filter(Boolean).join("・"), notes(messages));
  }

  function injuryEvidence(row) {
    const injuries = row.injuries;
    const labels = {out: "缺陣", injury: "受傷", doubtful: "出賽存疑", questionable: "出賽存疑",
      probable: "可能出賽", "day-to-day": "逐日觀察", "missing fixture": "未能出賽", suspension: "停賽"};
    const player = (issue, team = "") => {
      const status = labels[issue.status.toLowerCase()] ?? issue.status;
      const item = el("li", "", `${issue.player}（${team}${status}）`);
      if (issue.leaderLabels?.length) item.append(el("div", "", `核心球員・${issue.leaderLabels.join("、")}${issue.starBoost ? "・確定缺陣，傷停扣分加倍" : ""}`));
      if (issue.reason && issue.reason !== status) item.append(el("div", "plain-muted", issue.reason));
      return item;
    };
    const stars = injuries?.filter(issue => issue.starBoost).length ?? 0;
    if (Array.isArray(row.injurySources)) {
      const sources = row.injurySources;
      const teams = [row.home, row.away];
      const missing = teams.filter(team => !sources.some(source => source.teamId === team.id)).length;
      const content = teams.flatMap(team => {
        const heading = el("p");
        heading.append(el("strong", "", team.name));
        const issues = (injuries ?? []).filter(issue => issue.teamId === team.id);
        if (issues.length) return [heading, list(issues, issue => player(issue))];
        const checked = sources.some(source => source.teamId === team.id);
        return [heading, ...notes([checked ? "公開名單目前未列出傷停。" : "尚未取得這隊的公開傷停名單。"])];
      });
      const uniqueSources = [...new Map(sources.map(source => [source.source, source])).values()];
      for (const source of uniqueSources) {
        const stamp = Number.isFinite(source.checkedAt) ? `・${shortTime(source.checkedAt)} 查閱` : "";
        const note = el("p", "", "來源 ");
        const url = typeof source.url === "string" && /^https:\/\/www\.fotmob\.com\/matches\/[a-z0-9-]+\/[a-z0-9]+$/i.test(source.url);
        if (url) {
          const link = el("a", "", source.source);
          link.href = source.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          note.append(link, stamp);
        } else note.append(source.source + stamp);
        content.push(note);
      }
      const summary = missing === 2 ? "資料尚缺" :
        `${injuries?.length ?? 0} 人${stars ? `・${stars} 位核心缺陣` : ""}${missing ? "・一隊待確認" : ""}`;
      return evidence("傷停狀況", summary, content);
    }
    const content = injuries?.length ? [list(injuries, issue => player(issue, issue.teamId === row.home.id ? "主隊，" : "客隊，"))] :
      notes([injuries ? "來源尚未列出兩隊的傷停。" : "未取得本場的當前傷停資料。"]);
    return evidence("傷停狀況", injuries == null ? "資料尚缺" : `${injuries.length} 人${stars ? `・${stars} 位核心缺陣` : ""}`, content);
  }

  function previewEvidence(story) {
    const paragraphs = notes(story.paragraphs);
    const conclusions = list(story.conclusion, text => el("li", "", text));
    return evidence("賽前文案", shortTime(story.at), [...paragraphs, conclusions]);
  }

  function formEvidence(row) {
    const form = row.estimate.recentForm;
    if (!form) return null;
    const nba = row.estimate.win.length === 2;
    const scoring = nba ? ["得分", "失分"] : ["進球", "失球"];
    const outcome = value => value > 0 ? "勝" : value < 0 ? "敗" : "和";
    const averages = ({forAvg, againstAvg}) =>
      `場均${scoring[0]} ${forAvg.toFixed(1)}、${scoring[1]} ${againstAvg.toFixed(1)}`;
    const content = form.flatMap((team, index) => {
      const heading = el("p");
      heading.append(el("strong", "", index === 0 ? row.home.name : row.away.name));
      if (!team.games.length) return [heading, ...notes(["目前查無可核對的完賽比分。"])];
      const record = `${team.wins} 勝 ${nba ? "" : `${team.draws} 和 `}${team.losses} 敗`;
      const streak = team.streak?.games >= 2 ? `，近 ${team.streak.games} 場連${outcome(team.streak.result)}` : "";
      const previous = team.previous ? `較早 ${team.previous.games} 場${averages(team.previous)}。` : "";
      return [
        heading,
        ...notes([
          `近 ${team.games.length} 場 ${record}${streak}，${averages(team)}。`,
          previous,
          `近況佔這隊統計模型得失分基準的 ${probability(team.weight)}。`,
        ]),
        list(team.games, game => el("li", "", `${dateKey.format(game.time)} 對 ${game.opponent}・${outcome(game.f - game.a)} ${game.f}–${game.a}`)),
      ];
    });
    const counts = form.map(team => team.games.length);
    const summary = counts.every(count => count > 0) ? `主 ${form[0].wins} 勝・客 ${form[1].wins} 勝` : "部分資料尚缺";
    return evidence("近五場狀態", summary, content);
  }

  function historyEvidence(row) {
    const {estimate, home, away} = row;
    const {matchup, lastPair} = estimate;
    const lines = [`近期比分樣本主隊 ${estimate.samples[0]} 場、客隊 ${estimate.samples[1]} 場。`];
    const noWins = (record, name) => record.games && record.wins === 0 ? `${name}在這 ${record.games} 場未贏過。` : "";
    const meetings = (label, record) => {
      if (!record.games) return `${label}目前查無可核對場次。`;
      const awayRecord = {...record, wins: record.losses};
      return `${label}${record.games} 場，${home.name} ${record.wins} 勝、和局 ${record.draws}、${away.name} ${record.losses} 勝。${noWins(record, home.name)}${noWins(awayRecord, away.name)}`;
    };
    const atVenue = (label, record, team) => record.games ?
      `${label}${record.games} 場，${record.wins} 勝 ${record.draws} 和 ${record.losses} 敗。${noWins(record, team)}` :
      `${label}目前查無可核對場次。`;
    if (matchup) {
      lines.push(meetings("近五年交手 ", matchup.meetings));
      lines.push(matchup.venue ? `本場球場為 ${matchup.venue}${matchup.neutral ? "（中立場）" : ""}。` : "本場球場資料尚缺。");
      if (matchup.sameGround) lines.push(meetings(matchup.neutral ? "同球場中立場交手 " : "同球場且主客順序相同的交手 ", matchup.sameGround));
      if (matchup.homeAtVenue) lines.push(atVenue(`近兩年 ${home.name} 在此當主隊 `, matchup.homeAtVenue, home.name));
      if (matchup.awayAtVenue) lines.push(atVenue(`近兩年 ${away.name} 在此作客 `, matchup.awayAtVenue, away.name));
      if (matchup.matchupWeight || matchup.venueWeight) {
        lines.push(`統計模型中的勝負調整比重為交手 ${probability(matchup.matchupWeight)}、球場主客紀錄 ${probability(matchup.venueWeight)}。`);
      }
    }
    if (lastPair) lines.push(`最近一次交手在 ${dateKey.format(lastPair.time)}，依本場主客順序為 ${lastPair.score.f}–${lastPair.score.a}。`);
    if (row.historyErrors) lines.push(`${row.historyErrors} 次歷史查詢未完成。`);
    const count = matchup?.meetings?.games ?? estimate.headToHead;
    return evidence("交手與球場紀錄", `${matchup ? "近五年" : "近兩年"}交手 ${count} 場`, notes(lines));
  }

  function expertEvidence(row, league) {
    const tips = row.experts ?? [];
    const leaders = report.community?.leaders ?? [];
    const through = report.community?.through;
    const content = notes([leaders.length ? `本季命中率前三名${through ? `・結算資料截至 ${through}` : ""}` : "本季排名等待結算資料。"]);
    const ranks = entries => list([...entries.entries()], ([index, leader]) => {
      const item = el("li", "", `第 ${leader.rank ?? index + 1} 名 `);
      if (leader.profile) {
        const link = el("a", "", leader.author);
        link.href = leader.profile;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        item.append(link);
      } else item.append(document.createTextNode(leader.author));
      item.append(document.createTextNode(`・${leader.wins}/${leader.n} ${leader.source === "playsport" ? "注" : "場"}命中（${probability(leader.wins / leader.n)}）`));
      return item;
    });
    if (leaders.length) content.push(ranks(leaders));
    const playsport = report.community?.playsport;
    const board = playsport?.boards.find(({alliance}) => alliance === (league === "nba" ? 3 : 4));
    if (board) {
      const summary = el("p");
      const link = el("a", "", `玩運彩 ${league === "nba" ? "NBA" : "足球"}本季勝率榜`);
      link.href = board.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      summary.append(link);
      if (board.through) summary.append(document.createTextNode(`・排行截至 ${board.through}`));
      content.push(summary);
      if (board.leaders.length) content.push(ranks(board.leaders));
      else content.push(el("p", "", "目前尚無可核對的玩運彩排名。"));
      if (playsport.checkedAt && !tips.some(tip => tip.source === "playsport")) {
        content.push(el("p", "", `最近查閱 ${shortTime(playsport.checkedAt)}，本場未取得可採用的玩運彩公開選擇。`));
      }
    }
    if (!tips.length && !playsport?.checkedAt) content.push(el("p", "", "本場尚無可核對的公開賽前分析。"));
    if (tips.length) content.push(list(tips, tip => {
      const selection = `${sideNames[tip.pick]}${tip.market === "total" ? ` ${tip.line}` : ""}`;
      const status = tip.included ? "已納入綜合預測" : row.estimate ? "盤線不同" : "本場缺少綜合預測";
      const item = el("li", "", `${tip.source === "playsport" ? "玩運彩 " : ""}${tip.author}・${selection}・${status}。 ${tip.analysis} `);
      try {
        const url = new URL(tip.url);
        if (url.protocol === "https:") {
          const link = el("a", "", "查看來源");
          link.href = url.href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          item.append(link);
        }
      } catch { /* A malformed link does not hide the analysis. */ }
      return item;
    }));
    return evidence("大神分析", `本場 ${tips.filter(tip => tip.included).length} 筆採用`, content);
  }

  function renderVerification(row, nba) {
    const block = el("div", "verification");
    const result = row.evaluation;
    if (!result) {
      if (row.status === "completed") block.append(el("p", "", "這場沒有已保存的賽前預測。"));
      return block;
    }
    block.append(el("h4", "", "預測結果核對"));
    if (result.status !== "settled") {
      const note = result.status === "review" ? "待確認可結算的終場比分。" :
        result.status === "void" ? "賽事取消，已排除結算。" : "已保存賽前預測，等待賽果。";
      block.append(el("p", "", note));
      return block;
    }
    block.append(el("p", "", `結算比分 ${result.actual.join("–")}（主－客）・採用 ${shortTime(result.issuedAt)} 的賽前紀錄`));
    const grades = el("ul", "verification-list");
    const grade = (text, label, style) => {
      const item = el("li", "verification-line");
      item.append(el("span", "", text), el("span", `grade ${style}`, label));
      grades.append(item);
    };
    const outcome = value => value == null ? ["無明確方向", ""] : value === 1 ? ["命中", "hit"] : ["未中", "miss"];
    grade(`勝負・${sideNames[result.winner] ?? "無選擇"}`, ...outcome(result.winnerGrade));
    const totalGrades = {"-2": ["未中", "miss"], "-1": ["半失", "half"], 0: ["走盤", ""], 1: ["半中", "half"], 2: ["命中", "hit"]};
    grade(`大小・${sideNames[result.side] ?? "無選擇"} ${result.line}`,
      ...(totalGrades[result.totalGrade] ?? ["無明確方向", ""]));
    if (result.spread?.pick) {
      const home = result.spread.pick === "home";
      const team = home ? row.home : row.away;
      grade(`讓分・${team.name} ${signed(home ? result.spread.line : -result.spread.line)}`,
        ...(totalGrades[result.spread.grade * 2] ?? ["待核對", ""]));
    }
    if (!nba && result.scores?.length) {
      grade(`預測比分・${result.scores.map(score => score.join("–")).join("／")}`, ...outcome(result.scoreGrade));
    }
    block.append(grades);
    return block;
  }

  function spreadForecast(row) {
    const section = el("section", "detail-win spread-forecast");
    section.append(el("h4", "", "讓分盤"));
    const spread = row.estimate ?
      {...row.market?.handicap, probabilities: row.estimate.handicap} : row.evaluation?.spread;
    if (!Number.isFinite(spread?.line) || !spread.probabilities) {
      section.append(el("p", "plain-muted", `目前未取得 ${minimumBookmakers} 家同線讓分報價。`));
      return section;
    }
    const {line, books, probabilities: [awayCovers, , push, , homeCovers]} = spread;
    const values = el("div", "detail-win-outcomes");
    const addProbability = (team, side, points, p) => {
      const item = el("div", `detail-win-outcome ${side}`);
      item.append(el("span", "detail-win-team", team), el("span", "spread-line", signed(points)),
        el("strong", "", probability(p)), el("span", "detail-win-label", "過盤機率"));
      values.append(item);
    };
    addProbability(row.home.name, "home", line, homeCovers);
    addProbability(row.away.name, "away", -line, awayCovers);
    section.append(values, el("p", "spread-caption", `${books} 家同線・含延長賽${push > 0 ? `・走盤 ${probability(push)}` : ""}`));
    return section;
  }

  function totalLineMovement(move) {
    if (!move?.totalLine) return "盤線變化・尚無符合家數的較早紀錄";
    const {from, to, books, time} = move.totalLine;
    const direction = to > from ? "市場上修總分預期" : to < from ? "市場下修總分預期" : "盤線持平";
    return `盤線變化 ${from} → ${to}・${direction}（同一批 ${books} 家，基準 ${shortTime(time)}）`;
  }

  // The threshold is checked before display rounding. Push / half-win bins never count as a full win.
  const pickWindowMs = key => (key === "nba" ? 12 : 8) * 3600_000;
  function recommendations(row, nba, minimum) {
    const result = [];
    const e = row.estimate;
    if (!e) return result;
    const add = (label,p,source) => {
      if (Number.isFinite(p) && p >= minimum && p <= 1) result.push({label,p,source});
    };
    if (Number.isFinite(e.line) && e.totals?.length === 5) {
      const real = row.market?.total?.books >= minimumBookmakers && row.market.total.line === e.line;
      const source = real ? row.market.total.books + " 家同線" : "模型參考線";
      const unit = nba ? "分" : "球";
      add("小" + unit + " " + e.line, e.totals[0],source);
      add("大" + unit + " " + e.line, e.totals[4],source);
    }
    const line = row.market?.handicap;
    if (Number.isFinite(line?.line) && line.books >= minimumBookmakers && e.handicap?.length === 5) {
      const source = "讓分盤・" + line.books + " 家同線";
      add(row.home.name + " " + signed(line.line), e.handicap[4],source);
      add(row.away.name + " " + signed(-line.line), e.handicap[0],source);
    }
    return result.sort((a,b) => b.p - a.p);
  }

  let pickTimer;
  function renderPicks(now) {
    clearTimeout(pickTimer);
    const section = $("#football-picks"), list = $("#pick-list"), dialog = $("#pick-analysis");
    const paid = member();
    const cards = [];
    let next = Infinity;
    for (const group of report.groups) for (const row of group.rows) {
      const fixture = group.fixtures?.find(f => f.id === row.id);
      const id = group.key + "-" + row.id;
      if (!fixture || !row.estimate || !allowed(id)) continue;
      if (paid) {
        if (fixture.status !== "scheduled" || fixture.timeKnown === false || fixture.time !== row.time || row.time <= now) continue;
        const pickWindow = pickWindowMs(group.key);
        if (row.time > now + pickWindow) {
          next = Math.min(next, row.time - pickWindow);
          continue;
        }
        next = Math.min(next, row.time);
      }
      const bets = recommendations(row,group.key==="nba",paid ? .577 : 0);
      if (paid && !bets.length) continue;
      const item = {id,group,row:{...fixture,...row}};
      const card = el("button","pick-card");
      card.type = "button";
      card.dataset.pick = id;
      card.setAttribute("aria-haspopup","dialog");
      const meta = el("span","pick-meta");
      meta.append(leagueTag(group),el("span","",shortTime(row.time) + (row.time>now?" 開賽":"・"+fixtureStatus(fixture))));
      card.append(meta,el("span","pick-teams",row.home.name+"（主） vs "+row.away.name+"（客）"));
      for (const pick of paid ? bets : bets.slice(0,1)) {
        const line = el("span","pick-call",pick.label);
        line.append(el("strong","",probability(pick.p)));
        card.append(line,el("span","pick-price",pick.source));
      }
      card.append(el("span","pick-note",paid?"查看單場分析":"免費查看完整分析"));
      const display = () => renderDetail(item,dialog.querySelector(".detail"));
      card.addEventListener("click",()=>{
        if (!allowed(id) || (paid && serverNow() >= row.time)) return tick();
        dialog.dataset.pick = id;
        display();
        dialog.showModal();
        dialog.scrollTop = 0;
      });
      if (dialog.open && dialog.dataset.pick===id) display();
      cards.push({card,time:row.time});
    }
    if (dialog.open && !cards.some(c=>c.card.dataset.pick===dialog.dataset.pick)) dialog.close();
    $("#picks-title").textContent = paid ? "會員賽前精選" : "今日免費精選";
    $("#pick-time").textContent = paid ? cards.length + " 場達標" : "每日 1 場・台灣時間";
    $("#pick-caption").textContent = paid ? "籃球賽前 12 小時、足球賽前 8 小時內，大小球／分或讓分機率達 57.7% 即列入。開賽後移除。"
      : "每天提供一場完整分析，其他場次需登入會員。";
    list.replaceChildren(...cards.sort((a,b)=>a.time-b.time).map(x=>x.card));
    if (!cards.length) list.append(el("p","picks-empty",paid ?
      "目前時間範圍內沒有達標的盤口。" : "今日精選尚未公布。"));
    section.hidden = false;
    if (Number.isFinite(next)) pickTimer = setTimeout(()=>{if(report) { const t=serverNow(); renderBoard(t); renderPicks(t); }},Math.min(next-now+80,2147483647));
  }

  function renderDetail(item, panel = $("#detail")) {
    if (item && !allowed(item.id)) item = null;
    if (panel.id === "detail") $("#matches").hidden = Boolean(item && mobileLayout.matches && detailOrigin);
    panel.replaceChildren();
    panel.hidden = !item;
    if (!item) return;
    panel.tabIndex = -1;
    const {group, row} = item;
    const nba = group.key === "nba";
    const head = el("div", "detail-head");
    const kicker = el("div", "detail-kicker");
    kicker.append(el("span", "", "單場分析"), leagueTag(group));
    const title = el("h3", "", row.home.name);
    title.append(el("small", "", " 對 "), document.createTextNode(row.away.name));
    head.append(kicker, title, el("time", "kickoff",
      row.timeKnown === false ? `${kickoffText(row)} ・ 時間待定` : `${kickoffText(row)} 開賽`));
    if (row.home.original || row.away.original) {
      head.append(el("div", "original-teams", `${row.home.original ?? row.home.name} · ${row.away.original ?? row.away.name}`));
    }
    if (panel.id === "detail" && mobileLayout.matches) {
      const back = el("button", "detail-return", "返回賽事列表");
      back.type = "button";
      back.addEventListener("click", returnToMatches);
      head.append(back);
    }
    const body = el("div", "detail-body");
    body.append(detailWin(row, group, panel.id || "pick"));
    panel.append(head, body);
    const {estimate} = row;
    const story = row.story ?? row.evaluation?.story;
    if (!estimate) {
      body.append(el("p", "fixture-status", fixtureStatus(row)));
      if (row.observedScore) body.append(el("p", "observed-score", `${row.observedScore.join("–")}（主－客）`));
      body.append(renderVerification(row, nba));
      if (nba && row.evaluation?.spread) body.append(spreadForecast(row));
      if (story) body.append(previewEvidence(story));
      if (row.status === "scheduled" && row.time > Date.now()) {
        body.append(el("p", "plain-muted", row.time >= (report.forecastThrough ?? report.to) ?
          "接近開賽時會隨下午 4 點的報告更新。" : "目前缺少足夠的歷史比分或賽前盤口。"));
      }
      if (Array.isArray(row.experts)) body.append(injuryEvidence(row));
      if (row.status === "scheduled" || row.status === "tbd") body.append(expertEvidence(row, group.key));
      return;
    }
    if (row.time >= report.to) body.append(el("p", "preview-note", "提前預估・每日 16:00 重新計算"));
    const metrics = el("div", "metric-pair");
    const quarter = estimate.line * 2 % 1 !== 0;
    metrics.append(metric("大小盤線", String(estimate.line),
      multipleBooks(row.market) && row.market.total ? "多莊家同線盤" : "模型參考線", true),
      metric("預估總分", estimate.expectedTotal.toFixed(1), nba ? "含延長賽" : "90 分鐘含補時"));
    const totals = el("div", "totals-row");
    const words = quarter ? ["全小", "半小", "走盤", "半大", "全大"] : ["小分", "半小", "走盤", "半大", "大分"];
    estimate.totals.forEach((value, index) => {
      if (!quarter && value === 0 && index > 0 && index < 4) return;
      const item = el("span", "", words[index] + " ");
      item.append(el("strong", "", probability(value)));
      totals.append(item);
    });
    if (row.time <= Date.now() || row.evaluation?.status === "settled") body.append(renderVerification(row, nba));
    body.append(metrics, totals);
    if (row.market?.total) body.append(el("p", "plain-muted", totalLineMovement(row.move)));
    if (nba) body.append(spreadForecast(row));
    else if (estimate.scores?.length) {
      const scores = el("div", "scores");
      for (const score of estimate.scores) {
        const card = el("div", "score");
        card.append(el("strong", "", `${score.i}–${score.j}`), el("span", "", probability(score.p)));
        scores.append(card);
      }
      body.append(el("h4", "", "三個預測比分（主－客）"), scores);
    }
    if (story) body.append(previewEvidence(story));
    const recentForm = formEvidence(row);
    if (recentForm) body.append(recentForm);
    body.append(marketEvidence(row), historyEvidence(row), injuryEvidence(row), expertEvidence(row, group.key));
  }

  function groupMatches(group, now) {
    const forecasts = new Map(group.rows.map(row => [row.id, row]));
    const fixtures = group.fixtures ?? group.rows;
    const available = fixtures.filter(row => {
      if (selectedDate === upcoming) {
        return row.time > now && (row.status == null || row.status === "scheduled" || row.status === "tbd");
      }
      return !selectedDate || dateKey.format(row.time) === selectedDate;
    });
    return available.map(fixture => ({
      group, row: {status: "scheduled", ...fixture, ...forecasts.get(fixture.id)}, id: `${group.key}-${fixture.id}`,
    }));
  }

  function visibleMatches(now = Date.now()) {
    return report.groups.filter(group => filter === "all" || group.key === filter)
      .flatMap(group => groupMatches(group, now))
      .sort((a, b) => a.row.time - b.row.time);
  }

  function placeFeaturedFirst(items, now) {
    const pinned=[], ordinary=[];
    for (const item of items) {
      const {row,group,id}=item;
      const fixture=group.fixtures?.find(f=>f.id===row.id);
      const eligible=fixture?.status==="scheduled" && fixture.timeKnown!==false &&
        row.time===fixture.time && row.time>now && row.estimate;
      let picks=[];
      if (eligible && allowed(id)) {
        if (!member()) picks=recommendations(row,group.key==="nba",0).slice(0,1);
        else if (row.time-now<=pickWindowMs(group.key)) {
          picks=recommendations(row,group.key==="nba",.577);
        }
      }
      if (picks.length) pinned.push({...item,picks});
      else ordinary.push(item);
    }
    return [...pinned,...ordinary];
  }

  function matchesByDate(items, now) {
    const days = new Map();
    for (const item of items) {
      const date = item.picks ? "featured" : dateKey.format(item.row.time);
      if (!days.has(date)) days.set(date, []);
      days.get(date).push(item);
    }
    const today = dateKey.format(now);
    return [...days].map(([date, matches]) => {
      const heading = el("h3", "fixture-day");
      heading.id = `matches-on-${date}`;
      const highlighted = date === "featured";
      const stamp = highlighted ? el("span","featured-label","精選賽事") : el("time", "", `${date.slice(5).replace("-", "/")} ${dayName.format(matches[0].row.time)}${date === today ? "（今天）" : ""}`);
      if (!highlighted) stamp.dateTime = date;
      heading.append(stamp, el("span", "fixture-day-count", `${matches.length} 場`));
      const group = el("section", highlighted ? "fixture-group featured-first" : "fixture-group");
      group.setAttribute("aria-labelledby", heading.id);
      group.append(heading, ...matches.map(matchCard));
      return group;
    });
  }

  function renderBoard(now = Date.now()) {
    now = serverNow();
    const items = placeFeaturedFirst(visibleMatches(now), now);
    const unlocked = items.filter(item=>allowed(item.id));
    $(".board").classList.toggle("only-fixtures", !unlocked.length);
    if (!unlocked.some(item => item.id === selected)) {
      selected = unlocked[0]?.id ?? "";
      detailOrigin = null;
    }
    const list = $("#matches");
    if (items.length) {
      list.replaceChildren(...matchesByDate(items, now));
    } else {
      const groups = report.groups.filter(group => filter === "all" || group.key === filter);
      const hasUnknown = groups.some(group => group.partial || !group.hasSchedule);
      const empty = el("div", "list-empty");
      empty.append(el("h3", "", hasUnknown ? "部分賽程尚未確認" : "這個時段沒有比賽"),
        el("p", "", hasUnknown ? "目前的報告沒有取得完整賽程。" : selectedDate === upcoming ?
          "可切換比賽日期查看已開賽或已完賽的場次。" : "這一項賽事在目前選定的日期內無正式場次。"));
      if (filter === "unl" && !hasUnknown) {
        const link = el("a", "fixture-link", "查看 UEFA 歐國聯官方賽程");
        link.href = "https://www.uefa.com/uefanationsleague/news/02a2-1fea18abbcbc-456e846509e7-1000--2026-uefa-nations-league-league-phase-fixtures-by-team/";
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        empty.append(link);
      }
      list.replaceChildren(empty);
    }
    const estimates = items.filter(item => item.row.estimate).length;
    const scope = filter === "all" ? `${report.groups.length} 項賽事` : report.groups.find(group => group.key === filter)?.name;
    $("#count").textContent = `${scope}・${items.length} 場比賽・` + (member() ? estimates+" 場有預測" : "台灣時間");
    renderDetail(items.find(item => isActiveMatch(item.id)));
    renderPerformance();
  }

  function renderFilters(now = Date.now()) {
    const filters = $("#filters");
    const groups = report.groups.map(group => ({key: group.key, name: group.name, count: groupMatches(group, now).length}));
    const options = [{key: "all", name: "全部賽事", count: groups.reduce((n, group) => n + group.count, 0)}, ...groups];
    filters.replaceChildren(...options.map(option => {
      const button = el("button", "filter", option.name);
      button.type = "button";
      button.dataset.key = option.key;
      button.setAttribute("aria-pressed", String(option.key === filter));
      button.append(el("span", "filter-count", String(option.count)));
      button.addEventListener("click", () => {
        filter = option.key;
        detailOrigin = null;
        for (const child of filters.children) child.setAttribute("aria-pressed", String(child === button));
        renderBoard();
      });
      return button;
    }));
  }

  function renderScheduleTools() {
    $("#schedule-tools").hidden = !report.calendarTo;
    if (!report.calendarTo) return;
    const dates = $("#fixture-date");
    const options = [el("option", "", "即將開賽"), el("option", "", "全部日期")];
    options[0].value = upcoming;
    options[1].value = "";
    const today = dateKey.format(Date.now());
    for (let dayStart = report.calendarFrom; dayStart < report.calendarTo; dayStart += day) {
      const date = dateKey.format(dayStart);
      const option = el("option", "", `${date.slice(5).replace("-", "/")} ${dayName.format(dayStart)}${date === today ? "（今天）" : ""}`);
      option.value = date;
      options.push(option);
    }
    if (!options.some(option => option.value === selectedDate)) selectedDate = upcoming;
    dates.replaceChildren(...options);
    dates.value = selectedDate;
  }

  function renderPerformance() {
    const data = report.performance;
    $("#performance").hidden = !data;
    if (!data) return;
    const scope = filter === "all" ? "全部賽事" : report.groups.find(group => group.key === filter)?.name;
    $("#performance-scope").textContent = `${scope}・統計更新 ${shortTime(report.resultsUpdated ?? report.updated)}`;
    const empty = {hit: 0, total: 0};
    const tally = filter === "all" ? data.all : data.leagues[filter];
    const pending = tally?.pending ?? 0;
    $("#performance-count").textContent = `已結算 ${tally?.settled ?? 0} 場・待結算 ${pending} 場${tally?.void ? `・取消 ${tally.void} 場` : ""}`;
    const details = (summary, name, note) => metric(name, summary.total ? probability(summary.hit / summary.total) : "—",
      summary.total ? note ?? `${summary.hit}／${summary.total} 命中` : "累積中", false);
    const totals = tally?.totals ?? {hit: 0, total: 0, halfHit: 0, halfMiss: 0, push: 0};
    const weighted = {hit: totals.hit + totals.halfHit / 2, total: totals.total + (totals.halfHit + totals.halfMiss) / 2};
    const scoreLabel = "波膽命中率（足球賽事）";
    const footballScores = Object.entries(data.leagues).reduce((sum, [league, entry]) => {
      if (league !== "nba" && (filter === "all" || league === filter) && entry.scores) {
        sum.hit += entry.scores.hit;
        sum.total += entry.scores.total;
      }
      return sum;
    }, {hit: 0, total: 0});
    const spread = tally?.spread ?? {...empty, push: 0};
    const leagueMetric = filter === "nba" ? metric("讓分命中率", spread.total ? probability(spread.hit / spread.total) : "—",
      spread.total || spread.push ? `${spread.hit}／${spread.total}・走盤 ${spread.push}` : "累積中", false) :
      details(footballScores, scoreLabel);
    $("#performance-metrics").replaceChildren(details(tally?.winner ?? empty, "勝負命中率"),
      details(weighted, "大小分命中率", `${weighted.hit}／${weighted.total}・走盤 ${totals.push}`),
      leagueMetric);
  }

  function renderSources() {
    if (!member()) {
      $("#odds-status").textContent = "賽程採台灣時間。分析綜合多家莊家報價，資料不足時標示模型參考線。";
      $("#injury-status").textContent = "單場分析整合近期戰績、歷史交手與可取得的傷停資料。";
      return;
    }
    const all = report.groups.flatMap(group => group.rows);
    const international = all.filter(row => multipleBooks(row.market)).length;
    const notConnected = report.groups.some(group => group.issues?.some(issue => issue.includes("尚未設定 The Odds API")));
    $("#odds-status").textContent = international ? `${international} 場有多莊家盤口。${notConnected ? "其他賽事視資料來源及莊家報價而定。" : ""}` :
      notConnected ? "多莊家資料待連接 The Odds API。" : "目前尚無同市場達 3 家的多莊家盤口。";
    const coverage = all.filter(row => row.injuries !== null).length;
    $("#injury-status").textContent = `使用 ESPN 球隊歷史比分。${coverage} 場取得傷停來源，詳情可在單場分析中展開。`;
  }

  function render() {
    if (!reportIsValid(report)) {
      $("#report-date").textContent = "尚無報告";
      $("#report-window").textContent = "等待資料產出";
      $("#count").textContent = "目前沒有可讀取的報告";
      $("#detail").hidden = true;
      return;
    }
    showReportCaption();
    if (filter !== "all" && !report.groups.some(group => group.key === filter)) filter = "all";
    const now = Date.now();
    renderScheduleTools();
    renderFilters(now);
    renderBoard(now);
    renderPicks(serverNow());
    renderSources();
  }

  function message(text) {
    const box = $("#access-message");
    box.textContent = text;
    box.hidden = !text;
  }

  async function call(path, data) {
    const response = await fetch(service + path, {
      method: "POST", mode: "cors", credentials: "omit", cache: "no-store", redirect: "error",
      headers: {"Content-Type":"text/plain;charset=UTF-8"},
      body: JSON.stringify(data), signal: window.AbortSignal?.timeout?.(15000)
    });
    if (!response.ok) throw Object.assign(new Error("membership"),{status:response.status});
    return response.json();
  }

  function remember(value) {
    grant = value;
    try {
      if (value) sessionStorage.setItem(storageKey,value);
      else sessionStorage.removeItem(storageKey);
    } catch {}
  }

  function updateBadge() {
    const paid = member();
    $("#activation").hidden = paid;
    $("#sign-out").hidden = !paid;
    $("#entry-title").textContent = paid ? "會員分析已開通" : "邀請碼登入";
    $("#entry-help").textContent = paid ?
      "台灣時間 " + shortTime(access.expires) + " 到期，所有賽事均可查看。登出不會暫停計時。" :
      "免費版每天開放 1 場精選。輸入邀請碼即可查看所有場次。";
    $("#plan-name").textContent = paid ? access.days + " 日版" : "免費版";
    $("#membership").classList.toggle("active-plan",paid);
    if (!paid) $("#remaining").textContent = "輸入邀請碼";
    else countdown();
  }

  function countdown() {
    const time = Math.max(0,Math.ceil((access.expires-serverNow())/1000));
    const days = Math.floor(time / 86400);
    const hms = [Math.floor(time/3600)%24,Math.floor(time/60)%60,time%60].map(x=>String(x).padStart(2,"0")).join(":");
    $("#remaining").textContent = "剩 " + (days ? days+"天 " : "") + hms;
  }

  function clearAnalysis() {
    clearTimeout(pickTimer);
    const dialog = $("#pick-analysis");
    if (dialog.open) dialog.close();
    dialog.querySelector(".detail").replaceChildren();
    $("#football-picks").hidden = true;
    $("#pick-list").replaceChildren();
    $("#matches").hidden = false;
    $("#matches").replaceChildren();
    $("#detail").replaceChildren();
    $("#detail").hidden = true;
    $("#filters").replaceChildren();
    $("#schedule-tools").hidden = true;
    $("#performance").hidden = true;
    $("#count").textContent = "正在讀取賽程";
    report = null;
    selected = featured = shownDay = "";
    detailOrigin = null;
  }

  function leave(reason) {
    generation++;
    access = null;
    remember("");
    clearAnalysis();
    updateBadge();
    message(reason);
    refresh(true);
  }

  function tick() {
    if (access && !member()) return leave("邀請碼已到期，已切換為免費版。");
    if (access) countdown();
    if (shownDay && !access && shownDay!==dateKey.format(serverNow())) {
      clearAnalysis();
      refresh(true);
    }
  }

  async function refresh(explicit,code) {
    if (!explicit && Date.now()-lastRefresh < 5000) return;
    const attempt = ++generation;
    const btn = $("#refresh"), form = $("#activation");
    const submit = form.querySelector("button");
    btn.disabled = true;
    submit.disabled = true;
    lastRefresh = Date.now();
    try {
      const result = await call(code ? "login" : "report",code ? {code} : {session:grant});
      if (attempt!==generation) return;
      if (!reportIsValid(result.report) || !Number.isFinite(result.serverTime)) throw Error("format");
      if ((code || grant) && !(result.access?.expires > result.serverTime)) return leave("已切換為免費版。");
      const switched = !!result.access !== !!access || result.day!==shownDay;
      const changed = !report || switched || result.report.updated!==report.updated ||
        result.report.resultsUpdated!==report.resultsUpdated || result.featured?.id!==report.previewId;
      baseTime = result.serverTime;
      baseTick = performance.now();
      baseWall = Date.now();
      if (switched) clearAnalysis();
      access = result.access || null;
      if (access?.session) remember(access.session);
      featured = result.featured ? result.featured.key+"-"+result.featured.id : "";
      shownDay = result.day;
      report = result.report;
      report.previewId = result.featured?.id;
      if (code) { $("#pass-code").value=""; message(""); }
      updateBadge();
      if (changed || code || explicit) render();
      else { showReportCaption(); renderPicks(serverNow()); }
    } catch (err) {
      if (attempt!==generation) return;
      if (code) {
        message(err.status===401 ? "邀請碼無效、已到期或嘗試次數過多，請確認後再試。" : "登入服務暫時無法連線，請稍後重試。");
        $("#pass-code").focus();
      } else if (grant && err.status===401) {
        leave("登入已失效，請重新輸入有效的邀請碼。");
      } else {
        if (!report) {
          try {
            const response = await fetch("./report-data.js",{cache:"no-store"});
            const raw = (await response.text()).trim().replace(/^window\.PREGAME_REPORT = /,"").replace(/;$/,"");
            const schedule = JSON.parse(raw);
            if (attempt!==generation) return;
            if (reportIsValid(schedule) && schedule.groups.every(g=>g.rows.length===0 && g.fixtures.every(f=>!f.evaluation))) {
              report=schedule;
              render();
            }
          } catch {}
        }
        if (attempt===generation) showNotice("連線暫時中斷，請稍後重新讀取。");
      }
    } finally {
      if (generation===attempt) { btn.disabled=false; submit.disabled=false; }
    }
  }

  $("#membership").addEventListener("click",()=>{
    $("#entry").scrollIntoView({block:"center"});
    if (!member()) $("#pass-code").focus({preventScroll:true});
  });
  $("#activation").addEventListener("submit",event=>{
    event.preventDefault();
    const code=$("#pass-code").value.trim().toUpperCase();
    if (!/^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{8}$/.test(code)) {
      message("請輸入 8 碼英文與數字的組合。");
      return;
    }
    message("正在驗證邀請碼…");
    refresh(true,code);
  });
  $("#sign-out").addEventListener("click",()=>{
    const session=grant;
    leave("已登出，倒數仍會繼續。");
    if (session) call("logout",{session}).catch(()=>{});
  });
  $("#refresh").addEventListener("click",()=>refresh(true));
  $("#fixture-date").addEventListener("change",event=>{
    if (!report) return;
    selectedDate=event.target.value;
    selected="";
    detailOrigin=null;
    renderFilters(serverNow());
    renderBoard(serverNow());
  });
  mobileLayout.addEventListener("change",()=>{
    detailOrigin=null;
    if (report) renderBoard(serverNow());
  });
  const resume=()=>{
    tick();
    if (document.hidden || $("#refresh").disabled) return;
    if (report) { const t=serverNow(); if (document.visibilityState==="visible" && !detailOrigin) renderBoard(t); renderPicks(t); }
    refresh(false);
  };
  document.addEventListener("visibilitychange",resume);
  window.addEventListener("pageshow",resume);
  window.setInterval(tick,500);
  window.setInterval(resume,refreshInterval);
  refresh(true);
})();
