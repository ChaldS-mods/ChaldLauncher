import { useCallback, useEffect, useState } from "react";
import { call, errMsg } from "../api";
import { Empty, Skeleton } from "../components/ui";
import { t } from "../i18n";
import { mcHeadUrl } from "../../shared/types";

type ProfileData = {
  profile?: {
    chaldId?: string;
    displayName?: string;
    mcName?: string;
    bio?: string;
    level?: number;
    hours?: number;
    coins?: number;
    friendsCount?: number;
    buildsCount?: number;
    dailyStreak?: number;
    canClaimDaily?: boolean;
    dailyRewardCoins?: number;
    xpPercent?: number;
    xpIntoLevel?: number;
    xpLevelSize?: number;
    xpNextHours?: number;
    inventory?: Array<{ id?: string; name?: string; type?: string; description?: string }>;
    rewards?: Array<{ id?: string; title?: string; description?: string; coins?: number; unlocked?: boolean; claimed?: boolean }>;
    online?: boolean;
    activity?: Array<{ text?: string; kind?: string; at?: number }> | string;
    tags?: string[];
    favoriteVersion?: string;
    favoriteLoader?: string;
    favoriteMode?: string;
    timezone?: string;
    mcUuid?: string;
  };
};

export function ProfilePage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ProfileData | null>(null);
  const [tab, setTab] = useState<"overview" | "rewards" | "inventory">("overview");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const has = await call("friends:hasSession");
      if (!has) {
        setData(null);
        setError(t("profile.needAuth"));
        return;
      }
      const r = (await call("friends:profile")) as ProfileData;
      setData(r);
    } catch (e) {
      setError(errMsg(e));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const claim = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await call("friends:claimDaily");
      setToast(t("profile.claimed"));
      await load();
    } catch (e) {
      setToast(errMsg(e));
    } finally {
      setBusy(false);
      setTimeout(() => setToast(null), 2200);
    }
  };

  if (loading) {
    return (
      <div className="profile-page">
        <Skeleton rows={4} />
        <div style={{ marginTop: 12 }}>
          <Skeleton rows={3} />
        </div>
      </div>
    );
  }

  if (error || !data?.profile) {
    return (
      <div className="profile-page">
        <Empty icon="user" title={t("profile.signIn")} text={error || t("profile.needAuth")} />
      </div>
    );
  }

  const p = data.profile;
  const name = p.displayName || p.mcName || p.chaldId || "Player";
  const head = mcHeadUrl(p.mcName || p.chaldId || "Steve", p.mcUuid);
  const level = p.level ?? 1;
  const hours = p.hours ?? 0;
  const coins = p.coins ?? 0;
  const streak = p.dailyStreak ?? 0;
  const canClaim = !!p.canClaimDaily;
  const rewardCoins = p.dailyRewardCoins ?? 50;
  const xp = Math.max(0, Math.min(100, p.xpPercent ?? 0));
  const inv = p.inventory || [];
  const rewards = p.rewards || [];
  const tags = p.tags || [];
  const actList = Array.isArray(p.activity) ? p.activity : [];
  const skinName = encodeURIComponent(p.mcName || p.chaldId || "Steve");

  return (
    <div className="profile-page">
      <section className="profile-hero-card">
        <div className="profile-hero-card__banner">
          <div className="profile-hero-card__skin">
            <img src={`https://mc-heads.net/body/${skinName}/right`} alt="" />
          </div>
          <div className="profile-hero-card__level">
            <b>{level}</b>
            <span>{t("profile.level")}</span>
          </div>
        </div>
        <div className="profile-hero-card__body">
          <img className="profile-hero-card__avatar" src={head} alt="" />
          <div className="profile-hero-card__meta">
            <h2>{name}</h2>
            <div className="profile-hero-card__chips">
              <span className="chip">@{p.chaldId}</span>
              {p.online ? <span className="chip chip--ok">● Online</span> : null}
            </div>
            <p className="muted">{p.bio || "—"}</p>
          </div>
          <div className="profile-hero-card__actions">
            <button type="button" className="btn btn--primary" disabled={!canClaim || busy} onClick={() => void claim()}>
              {canClaim ? `◉ ${t("profile.claim")} +${rewardCoins}` : `✓ ${t("profile.claimed")}`}
            </button>
          </div>
        </div>
      </section>

      <div className="profile-stats">
        <div className="profile-stat"><span className="profile-stat__ico">★</span><div><b>{level}</b><span>{t("profile.level")}</span></div></div>
        <div className="profile-stat"><span className="profile-stat__ico">◷</span><div><b>{hours}</b><span>{t("profile.hours")}</span></div></div>
        <div className="profile-stat"><span className="profile-stat__ico">☺</span><div><b>{p.friendsCount ?? 0}</b><span>{t("profile.friends")}</span></div></div>
        <div className="profile-stat"><span className="profile-stat__ico">◉</span><div><b>{coins}</b><span>{t("profile.coins")}</span></div></div>
      </div>

      <div className="profile-layout">
        <div className="profile-main">
          <div className="profile-tabs">
            <button type="button" className={`profile-tab${tab === "overview" ? " is-active" : ""}`} onClick={() => setTab("overview")}>Обзор</button>
            <button type="button" className={`profile-tab${tab === "rewards" ? " is-active" : ""}`} onClick={() => setTab("rewards")}>
              {t("profile.rewards")} <span className="profile-tab__n">{rewards.filter((r) => r.unlocked).length}</span>
            </button>
            <button type="button" className={`profile-tab${tab === "inventory" ? " is-active" : ""}`} onClick={() => setTab("inventory")}>
              {t("profile.inventory")} <span className="profile-tab__n">{inv.length}</span>
            </button>
          </div>

          {tab === "overview" && (
            <div className="profile-panels">
              <article className="profile-card">
                <h3>{t("profile.bio")}</h3>
                <p className="muted">{p.bio || "—"}</p>
                <dl className="profile-facts">
                  <div><dt>Версия</dt><dd>{p.favoriteVersion || "—"}</dd></div>
                  <div><dt>Загрузчик</dt><dd>{p.favoriteLoader || "—"}</dd></div>
                  <div><dt>Режим</dt><dd>{p.favoriteMode || "—"}</dd></div>
                  <div><dt>Часовой пояс</dt><dd>{p.timezone || "—"}</dd></div>
                </dl>
                {tags.length > 0 && <div className="profile-tags">{tags.map((x) => <span key={x}>{x}</span>)}</div>}
              </article>
              <article className="profile-card">
                <h3>Активность</h3>
                {actList.length === 0 ? <p className="muted">Пока нет записей</p> : (
                  <ul className="profile-timeline">{actList.slice(0, 8).map((a, i) => <li key={i}><b>{a.text || a.kind}</b></li>)}</ul>
                )}
              </article>
            </div>
          )}

          {tab === "rewards" && (
            <div className="profile-rewards">
              <article className="profile-card">
                <div className="profile-row-between">
                  <h3>{t("profile.streak")}</h3>
                  <span className="muted">{streak} дн.</span>
                </div>
                <div className="profile-streak">
                  {Array.from({ length: 7 }, (_, i) => {
                    const day = i + 1;
                    const on = day <= streak;
                    return <span key={day} className={on ? (day === streak ? "on today" : "on") : ""}>{day}</span>;
                  })}
                </div>
                <button type="button" className="btn btn--primary" disabled={!canClaim || busy} onClick={() => void claim()}>
                  {canClaim ? `◉ ${t("profile.claim")} +${rewardCoins}` : `✓ ${t("profile.claimed")}`}
                </button>
              </article>
              <div className="profile-reward-grid">
                {rewards.map((r) => (
                  <div key={r.id || r.title} className={`profile-reward${r.unlocked ? "" : " is-locked"}`}>
                    <b>{r.title || r.id}</b>
                    <span className="muted">{r.description}</span>
                    <span className="profile-reward__coins">◉ {r.coins ?? 0}</span>
                  </div>
                ))}
                {rewards.length === 0 && <p className="muted">Награды появятся по мере игры</p>}
              </div>
            </div>
          )}

          {tab === "inventory" && (
            <div className="profile-inv-grid">
              {inv.length === 0 && <Empty icon="package" title={t("profile.emptyInv")} />}
              {inv.map((it) => (
                <div key={it.id || it.name} className="profile-inv-item">
                  <b>{it.name || it.id}</b>
                  <span className="muted">{it.description || it.type}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <aside className="profile-side">
          <article className="profile-card">
            <div className="profile-level-row">
              <span className="profile-level-badge">{level}</span>
              <div>
                <b>{t("profile.level")} {level}</b>
                <small className="muted">До следующего — {(p.xpLevelSize ?? 12) - (p.xpIntoLevel ?? 0)} ч</small>
              </div>
            </div>
            <div className="profile-xp"><span style={{ width: `${xp}%` }} /></div>
            <div className="profile-xp-labels muted">
              <span>{hours} ч</span>
              <span>{p.xpNextHours ?? (Math.floor(hours / 12) + 1) * 12} ч</span>
            </div>
          </article>
          <article className="profile-card">
            <h3>{t("profile.daily")}</h3>
            <p className="muted">{canClaim ? `Забери +${rewardCoins} монет за сегодняшний вход.` : `Серия ${streak} дн. Заходи завтра.`}</p>
            <button type="button" className={`btn${canClaim ? " btn--primary" : ""}`} disabled={!canClaim || busy} onClick={() => void claim()}>
              {canClaim ? t("profile.claim") : t("profile.claimed")}
            </button>
          </article>
        </aside>
      </div>

      {toast && <div className="profile-toast">{toast}</div>}
    </div>
  );
}
