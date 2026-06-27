// ============================================================
//  LumiPlugin — script.js
//  Gestion du site joueurs : fetch, rendu, recherche, modale
// ============================================================

const API_URL = '/api/players'; // relatif si servi par Express, sinon mettre l'URL absolue

// ── Particules ────────────────────────────────────────────────

(function initParticles() {
    const canvas = document.getElementById('particles-canvas');
    const ctx = canvas.getContext('2d');
    let particles = [];
    let animId;

    function resize() {
        canvas.width  = window.innerWidth;
        canvas.height = window.innerHeight;
    }

    function createParticle() {
        return {
            x: Math.random() * canvas.width,
            y: Math.random() * canvas.height,
            r: Math.random() * 1.5 + 0.3,
            vx: (Math.random() - 0.5) * 0.3,
            vy: (Math.random() - 0.5) * 0.3,
            alpha: Math.random() * 0.5 + 0.1,
            color: Math.random() > 0.5 ? '124,58,237' : '6,182,212',
        };
    }

    function init() {
        resize();
        particles = Array.from({ length: 80 }, createParticle);
    }

    function draw() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        particles.forEach(p => {
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${p.color},${p.alpha})`;
            ctx.fill();

            p.x += p.vx;
            p.y += p.vy;

            // Rebond sur les bords
            if (p.x < 0 || p.x > canvas.width)  p.vx *= -1;
            if (p.y < 0 || p.y > canvas.height) p.vy *= -1;
        });
        animId = requestAnimationFrame(draw);
    }

    window.addEventListener('resize', () => {
        cancelAnimationFrame(animId);
        init();
        draw();
    });

    init();
    draw();
})();

// ── Données & Refresh optimisé ──────────────────────────────────

let allPlayers = [];
// UUID du joueur dont la modale est ouverte (ou null)
let openModalUuid = null;

async function fetchPlayers(silent = false) {
    const grid    = document.getElementById('players-grid');
    const loading = document.getElementById('loading-state');
    const empty   = document.getElementById('empty-state');

    if (!silent) {
        loading.style.display = 'block';
        empty.style.display   = 'none';
        grid.innerHTML = '';
    }

    try {
        const res = await fetch(API_URL);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const freshPlayers = await res.json();

        if (silent) {
            // ✔ Mode silent : patch chirurgical, zéro reconstruction inutile
            smartRefresh(freshPlayers);
        } else {
            allPlayers = freshPlayers;
            document.getElementById('count-num').textContent = allPlayers.length;
            renderPlayers(allPlayers);
            updateCharts(allPlayers);
        }

        updateLastRefreshTime();

    } catch (err) {
        console.warn('Impossible de charger les joueurs:', err.message);
        if (!silent) {
            allPlayers = getDemoPlayers();
            document.getElementById('count-num').textContent = allPlayers.length;
            renderPlayers(allPlayers);
            updateCharts(allPlayers);
        }
    } finally {
        if (!silent) loading.style.display = 'none';
    }
}

/**
 * Met à jour la page de façon minimale :
 * - Patch des champs qui ont changé dans les cartes existantes
 * - Ajout des nouvelles cartes
 * - Suppression des cartes obsolètes
 * - Mise à jour du graphique seulement si le top 5 a bougé
 * - Mise à jour de la modale si elle est ouverte
 */
function smartRefresh(freshPlayers) {
    const grid = document.getElementById('players-grid');
    if (!grid) return;

    // ─ Index UUID → données pour accès O(1)
    const freshMap  = new Map(freshPlayers.map(p => [p.uuid, p]));
    const oldMap    = new Map(allPlayers.map(p => [p.uuid, p]));

    // ─ Compteur
    if (freshPlayers.length !== allPlayers.length) {
        document.getElementById('count-num').textContent = freshPlayers.length;
    }

    // ─ Patch des cartes existantes
    const existingCards = grid.querySelectorAll('.player-card[data-uuid]');
    existingCards.forEach(card => {
        const uuid = card.getAttribute('data-uuid');
        const fresh = freshMap.get(uuid);
        if (!fresh) {
            // Joueur disparu → retrait avec fondu
            card.style.transition = 'opacity 0.3s, transform 0.3s';
            card.style.opacity = '0';
            card.style.transform = 'scale(0.9)';
            setTimeout(() => card.remove(), 310);
        } else {
            const old = oldMap.get(uuid);
            if (old && JSON.stringify(old) !== JSON.stringify(fresh)) {
                patchCard(card, old, fresh);
            }
        }
    });

    // ─ Nouvelles cartes
    const renderedUuids = new Set([...existingCards].map(c => c.getAttribute('data-uuid')));
    freshPlayers.forEach((player, i) => {
        if (!renderedUuids.has(player.uuid)) {
            const card = createCard(player, i);
            card.style.opacity = '0';
            card.style.transform = 'scale(0.95)';
            grid.appendChild(card);
            // Apparition avec fondu
            requestAnimationFrame(() => {
                card.style.transition = 'opacity 0.4s, transform 0.4s';
                card.style.opacity = '1';
                card.style.transform = '';
            });
        }
    });

    // ─ Graphiques : recalcul seulement si le top 5 de la stat courante a changé
    const field = STAT_MAPPING[currentStat].field;
    const oldTop5 = [...allPlayers].sort((a,b)=>(b[field]??0)-(a[field]??0)).slice(0,5).map(p=>`${p.uuid}:${p[field]??0}`);
    const newTop5 = [...freshPlayers].sort((a,b)=>(b[field]??0)-(a[field]??0)).slice(0,5).map(p=>`${p.uuid}:${p[field]??0}`);
    if (oldTop5.join() !== newTop5.join()) {
        updateCharts(freshPlayers);
    }

    // ─ Mise à jour de la modale ouverte en live
    if (openModalUuid) {
        const fresh = freshMap.get(openModalUuid);
        if (fresh) patchModal(fresh);
    }

    // ─ Réapplication du filtre de recherche si actif (sans reconstruire)
    const q = document.getElementById('search-input')?.value?.trim().toLowerCase();
    if (q) {
        grid.querySelectorAll('.player-card[data-uuid]').forEach(card => {
            const uuid = card.getAttribute('data-uuid');
            const p = freshMap.get(uuid) || oldMap.get(uuid);
            const match = p && (
                p.minecraft_username.toLowerCase().includes(q) ||
                (p.discord_username||'').toLowerCase().includes(q) ||
                (p.discord_tag||'').toLowerCase().includes(q)
            );
            card.style.display = match ? '' : 'none';
        });
    }

    // ─ Commit
    allPlayers = freshPlayers;
}

/**
 * Met à jour chirurgicalement les champs d'une carte qui ont changé.
 * Ne touche jamais aux éléments inchangés.
 */
function patchCard(card, old, fresh) {
    // Username
    if (old.minecraft_username !== fresh.minecraft_username) {
        const el = card.querySelector('.card-name');
        if (el) el.textContent = escapeHtml(fresh.minecraft_username);
    }

    // Discord
    const discordChanged = old.discord_id !== fresh.discord_id ||
                           old.discord_username !== fresh.discord_username;
    if (discordChanged) {
        const el = card.querySelector('.card-discord');
        if (el) {
            el.innerHTML = fresh.discord_id
                ? `<svg class="discord-icon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057c.002.022.015.043.03.055a19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 13.986 13.986 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg>${escapeHtml(fresh.discord_username)}`
                : `<span style="opacity:0.4;font-style:italic">Non lié</span>`;
        }
    }

    // Level
    if (old.level !== fresh.level) {
        const spans = card.querySelectorAll('.card-level span');
        if (spans[1]) spans[1].textContent = fresh.level ?? '?';
    }

    // Statut en ligne
    if (old.is_online !== fresh.is_online) {
        const wrap = card.querySelector('.card-avatar-wrap');
        if (wrap) {
            const existing = wrap.querySelector('.card-online-dot');
            if (fresh.is_online && !existing) {
                const dot = document.createElement('span');
                dot.className = 'card-online-dot';
                dot.title = 'En ligne';
                wrap.appendChild(dot);
            } else if (!fresh.is_online && existing) {
                existing.remove();
            }
        }
    }

    // Mise à jour du listener click avec les données fraîches
    card._playerData = fresh;
}

/**
 * Anime un élément DOM de oldVal à newVal en ~600ms avec easing ease-out.
 * @param {HTMLElement} el - L'élément dont le textContent sera animé
 * @param {number} oldVal - Valeur de départ
 * @param {number} newVal - Valeur cible
 * @param {function} formatter - Fonction de formatage (ex: n => `${n} blocs`)
 * @param {number} [duration=600] - Durée en ms
 */
function animateCounter(el, oldVal, newVal, formatter, duration = 600) {
    if (!el || oldVal === newVal) return;
    flashElement(el);

    const startTime = performance.now();
    const isFloat   = !Number.isInteger(newVal) || !Number.isInteger(oldVal);

    function tick(now) {
        const elapsed  = now - startTime;
        const progress = Math.min(elapsed / duration, 1);
        // Easing ease-out cubique
        const eased    = 1 - Math.pow(1 - progress, 3);
        const current  = oldVal + (newVal - oldVal) * eased;
        el.textContent = formatter(isFloat ? current : Math.round(current));
        if (progress < 1) requestAnimationFrame(tick);
        else el.textContent = formatter(newVal); // valeur exacte à la fin
    }
    requestAnimationFrame(tick);
}

/**
 * Ajoute brièvement la classe flash cyan sur un élément.
 */
function flashElement(el) {
    el.classList.remove('stat-value-flash');
    // Force reflow pour relancer l'animation si déjà présente
    void el.offsetWidth;
    el.classList.add('stat-value-flash');
    setTimeout(() => el.classList.remove('stat-value-flash'), 650);
}

// Cache des dernières valeurs affichées dans la modale pour calculer le delta
const _modalCache = {};

/**
 * Met à jour en live les valeurs de la modale ouverte avec animations.
 */
function patchModal(fresh) {
    const uid = fresh.uuid;

    // Champs texte simples (pas de compteur)
    document.getElementById('modal-username').textContent     = fresh.minecraft_username;
    document.getElementById('modal-level-value').textContent  = fresh.level ?? '?';
    const discordVal = fresh.discord_id ? (fresh.discord_tag || fresh.discord_username) : 'Non lié';
    document.getElementById('modal-discord').textContent      = discordVal;
    document.getElementById('modal-lastjoin').textContent     = formatLastJoin(fresh.last_join, fresh.is_online);

    // Champs numériques avec animation compteur
    const prev = _modalCache[uid] || {};

    animateCounter(
        document.getElementById('modal-playtime'),
        prev.playtime ?? fresh.playtime,
        fresh.playtime ?? 0,
        v => formatPlaytime(v)
    );

    animateCounter(
        document.getElementById('modal-placed'),
        prev.blocks_placed ?? fresh.blocks_placed ?? 0,
        fresh.blocks_placed ?? 0,
        v => `${Math.round(v).toLocaleString('fr-FR')}`
    );

    animateCounter(
        document.getElementById('modal-broken'),
        prev.blocks_broken ?? fresh.blocks_broken ?? 0,
        fresh.blocks_broken ?? 0,
        v => `${Math.round(v).toLocaleString('fr-FR')}`
    );

    animateCounter(
        document.getElementById('modal-deaths'),
        prev.deaths ?? fresh.deaths ?? 0,
        fresh.deaths ?? 0,
        v => `${Math.round(v)}`
    );

    animateCounter(
        document.getElementById('modal-distance'),
        prev.distance_traveled ?? fresh.distance_traveled ?? 0,
        fresh.distance_traveled ?? 0,
        v => formatDistance(v)
    );

    // Mettre à jour le cache
    _modalCache[uid] = {
        playtime:          fresh.playtime ?? 0,
        blocks_placed:     fresh.blocks_placed ?? 0,
        blocks_broken:     fresh.blocks_broken ?? 0,
        deaths:            fresh.deaths ?? 0,
        distance_traveled: fresh.distance_traveled ?? 0,
    };
}


function updateLastRefreshTime() {
    const el = document.getElementById('last-refresh');
    if (!el) return;
    const now = new Date();
    el.textContent = [now.getHours(), now.getMinutes(), now.getSeconds()]
        .map(n => String(n).padStart(2, '0')).join(':');
    el.parentElement.classList.add('refresh-flash');
    setTimeout(() => el.parentElement.classList.remove('refresh-flash'), 600);
}

// ── Rendu ──────────────────────────────────────────────────────

function renderPlayers(players) {
    const grid  = document.getElementById('players-grid');
    const empty = document.getElementById('empty-state');

    grid.innerHTML = '';

    if (players.length === 0) {
        empty.style.display = 'block';
        return;
    }
    empty.style.display = 'none';

    players.forEach((player, i) => {
        const card = createCard(player, i);
        grid.appendChild(card);
    });
}

function createCard(player, index) {
    const card = document.createElement('div');
    card.className = 'player-card';
    card.style.animationDelay = `${index * 60}ms`;
    card.setAttribute('data-uuid', player.uuid);
    card._playerData = player;

    const avatarUrl = `https://mc-heads.net/avatar/${player.uuid}/72.png`;
    const levelText = player.level ?? '?';

    const hasDiscord = !!player.discord_id;
    const discordHtml = hasDiscord
        ? `<svg class="discord-icon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057c.002.022.015.043.03.055a19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 13.986 13.986 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.030zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/>
            </svg>
            ${escapeHtml(player.discord_username)}`
        : `<span style="opacity: 0.4; font-style: italic;">Non lié</span>`;

    card.innerHTML = `
        <div class="card-avatar-wrap">
            <div class="card-avatar-glow"></div>
            <img class="card-avatar"
                 src="${avatarUrl}"
                 alt="${escapeHtml(player.minecraft_username)}"
                 loading="lazy"
                 onerror="this.src='https://mc-heads.net/avatar/steve/72.png'">
            ${player.is_online ? '<span class="card-online-dot" title="En ligne"></span>' : ''}
        </div>
        <div class="card-name">${escapeHtml(player.minecraft_username)}</div>
        <div class="card-discord">
            ${discordHtml}
        </div>
        <div class="card-level">
            <span>Niv.</span>
            <span>${levelText}</span>
        </div>
    `;

    // Utilise _playerData (toujours à jour) pour la modale
    card.addEventListener('click', () => openModal(card._playerData));
    card.addEventListener('mousemove', onCardTilt);
    card.addEventListener('mouseleave', onCardTiltReset);

    return card;
}

// ── Tilt 3D ────────────────────────────────────────────────────

function onCardTilt(e) {
    const card = e.currentTarget;
    const rect = card.getBoundingClientRect();
    const cx   = rect.left + rect.width  / 2;
    const cy   = rect.top  + rect.height / 2;
    const dx   = (e.clientX - cx) / (rect.width  / 2);
    const dy   = (e.clientY - cy) / (rect.height / 2);
    card.style.transform = `translateY(-6px) scale(1.02) rotateX(${-dy * 6}deg) rotateY(${dx * 6}deg)`;
}

function onCardTiltReset(e) {
    e.currentTarget.style.transform = '';
}

// ── Modale ─────────────────────────────────────────────────────

const modalOverlay = document.getElementById('modal-overlay');
const modalClose   = document.getElementById('modal-close');

function openModal(player) {
    openModalUuid = player.uuid; // Track pour la mise à jour live
    document.getElementById('modal-avatar').src =
        `https://mc-heads.net/avatar/${player.uuid}/128.png`;
    patchModal(player);
    modalOverlay.classList.add('open');
    document.body.style.overflow = 'hidden';
}

function closeModal() {
    openModalUuid = null;
    modalOverlay.classList.remove('open');
    document.body.style.overflow = '';
}

modalClose.addEventListener('click', closeModal);
modalOverlay.addEventListener('click', e => {
    if (e.target === modalOverlay) closeModal();
});
document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeModal();
});

// ── Recherche ──────────────────────────────────────────────────

document.getElementById('search-input').addEventListener('input', e => {
    const q = e.target.value.toLowerCase().trim();
    const filtered = allPlayers.filter(p =>
        p.minecraft_username.toLowerCase().includes(q) ||
        (p.discord_username || '').toLowerCase().includes(q) ||
        (p.discord_tag || '').toLowerCase().includes(q)
    );
    renderPlayers(filtered);
});

function filterPlayers(q) {
    const lower = q.toLowerCase();
    const grid = document.getElementById('players-grid');
    const freshMap = new Map(allPlayers.map(p => [p.uuid, p]));
    grid.querySelectorAll('.player-card[data-uuid]').forEach(card => {
        const uuid = card.getAttribute('data-uuid');
        const p = freshMap.get(uuid);
        const match = p && (
            p.minecraft_username.toLowerCase().includes(lower) ||
            (p.discord_username||'').toLowerCase().includes(lower) ||
            (p.discord_tag||'').toLowerCase().includes(lower)
        );
        card.style.display = match ? '' : 'none';
    });
}

// ── Helpers ────────────────────────────────────────────────────

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function formatDate(timestamp) {
    if (!timestamp) return 'Inconnu';
    // timestamp est en secondes UNIX
    const d = new Date(Number(timestamp) * 1000);
    return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
}

function formatPlaytime(seconds) {
    if (!seconds || seconds < 0) return '0 min';
    const m = Math.floor(seconds / 60);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    const remM = m % 60;
    return `${h} h ${remM} min`;
}

function formatLastJoin(timestamp, isOnline) {
    if (isOnline) return '🟢 En ligne';
    if (!timestamp) return 'Jamais';
    const diffMs = Date.now() - (timestamp * 1000);
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return 'Il y a quelques secondes';
    if (diffMins < 60) return `Il y a ${diffMins} min`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `Il y a ${diffHours} h`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) return 'Hier';
    if (diffDays < 7) return `Il y a ${diffDays} j`;
    
    const d = new Date(timestamp * 1000);
    return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
}

function formatDistance(blocks) {
    if (!blocks || blocks < 0) return '0 m';
    if (blocks < 1000) return `${Math.floor(blocks)} m`;
    const km = (blocks / 1000).toFixed(1);
    return `${km} km`;
}

// ── Données de démo (si l'API n'est pas disponible) ────────────

function getDemoPlayers() {
    return [
        { uuid: '069a79f444e94726a5befca90e38aaf5', minecraft_username: 'Notch',       discord_username: 'notch',       discord_tag: 'notch#0001',       level: 15, linked_at: 1700000000, playtime: 500000, deaths: 3, blocks_broken: 12400, blocks_placed: 9800, distance_traveled: 45000, last_join: Math.floor(Date.now() / 1000) - 3600 },
        { uuid: '853c80ef3c3749fdaa49938b674adae6', minecraft_username: 'Dream',       discord_username: 'dream',       discord_tag: 'dream#0001',       level: 42, linked_at: 1700100000, playtime: 800000, deaths: 12, blocks_broken: 34500, blocks_placed: 21000, distance_traveled: 89000, last_join: Math.floor(Date.now() / 1000) - 7200 },
        { uuid: '61699b2ed3274a019f1e0ea8c3f06bc6', minecraft_username: 'Technoblade', discord_username: 'techno',      discord_tag: 'techno#0001',      level: 99, linked_at: 1700200000, playtime: 999999, deaths: 0, blocks_broken: 99999, blocks_placed: 54000, distance_traveled: 120000, last_join: Math.floor(Date.now() / 1000) - 100 },
        { uuid: 'f498513ce8c84773be26ecdd95f4702a', minecraft_username: 'xNestorio',   discord_username: 'xnestorio',   discord_tag: 'xnestorio#0001',   level: 28, linked_at: 1700300000, playtime: 340000, deaths: 8, blocks_broken: 25600, blocks_placed: 18000, distance_traveled: 31000, last_join: Math.floor(Date.now() / 1000) - 18000 },
        { uuid: '4565e5f7bc43456f9fc4fb91f6ec40fc', minecraft_username: 'Sapnap',      discord_username: 'sapnap',      discord_tag: 'sapnap#0001',      level: 31, linked_at: 1700400000, playtime: 420000, deaths: 15, blocks_broken: 19000, blocks_placed: 23000, distance_traveled: 40000, last_join: Math.floor(Date.now() / 1000) - 86400 },
        { uuid: 'b876ec32e396476ba1158438d83c67d4', minecraft_username: 'GeorgeNotFound', discord_username: 'george',   discord_tag: 'george#0001',      level: 12, linked_at: 1700500000, playtime: 150000, deaths: 22, blocks_broken: 8000, blocks_placed: 6000, distance_traveled: 12000, last_join: Math.floor(Date.now() / 1000) - 172800 },
    ];
}

// ── Gestion des onglets ───────────────────────────────────────

function switchTab(tabId) {
    document.getElementById('players-tab').style.display = tabId === 'players' ? 'block' : 'none';
    document.getElementById('stats-tab').style.display = tabId === 'stats' ? 'block' : 'none';

    const btnPlayers = document.getElementById('tab-btn-players');
    const btnStats = document.getElementById('tab-btn-stats');

    if (tabId === 'players') {
        btnPlayers.classList.add('active');
        btnStats.classList.remove('active');
    } else {
        btnPlayers.classList.remove('active');
        btnStats.classList.add('active');
        // Mettre à jour les graphiques à l'affichage de l'onglet
        if (allPlayers.length > 0) {
            updateCharts(allPlayers);
        }
    }
}

// ── Gestion des statistiques & Graphiques personnalisés ───────

let currentStat = 'playtime';

const STAT_MAPPING = {
    playtime: {
        field: 'playtime',
        title: 'Temps de jeu (Top 5)',
        unit: 'heures',
        color: 'linear-gradient(to top, #7c3aed, #06b6d4)'
    },
    broken: {
        field: 'blocks_broken',
        title: 'Blocs cassés (Top 5)',
        unit: 'blocs',
        color: 'linear-gradient(to top, #6d28d9, #a78bfa)'
    },
    placed: {
        field: 'blocks_placed',
        title: 'Blocs posés (Top 5)',
        unit: 'blocs',
        color: 'linear-gradient(to top, #4f46e5, #818cf8)'
    },
    deaths: {
        field: 'deaths',
        title: 'Morts (Top 5)',
        unit: 'morts',
        color: 'linear-gradient(to top, #dc2626, #f87171)'
    },
    distance: {
        field: 'distance_traveled',
        title: 'Distance parcourue (Top 5)',
        unit: 'mètres',
        color: 'linear-gradient(to top, #059669, #34d399)'
    }
};

function selectStat(statId) {
    currentStat = statId;

    // Mettre à jour les classes actives sur les boutons du panneau
    document.querySelectorAll('.sidebar-btn').forEach(btn => {
        btn.classList.remove('active');
    });
    const activeBtn = document.getElementById(`btn-stat-${statId}`);
    if (activeBtn) {
        activeBtn.classList.add('active');
    }

    if (allPlayers.length > 0) {
        updateCharts(allPlayers);
    }
}

function formatStatValueShort(player, statId) {
    const field = STAT_MAPPING[statId].field;
    const val = player[field] ?? 0;
    
    if (statId === 'playtime') {
        const m = Math.floor(val / 60);
        if (m < 60) return `${m}m`;
        const h = (m / 60).toFixed(1);
        return `${h}h`;
    }
    if (statId === 'distance') {
        if (val < 1000) return `${Math.floor(val)}m`;
        return `${(val / 1000).toFixed(1)}km`;
    }
    if (statId === 'broken' || statId === 'placed') {
        return `${val} blc`;
    }
    if (statId === 'deaths') {
        return `${val} mort${val > 1 ? 's' : ''}`;
    }
    return val;
}

function updateCharts(players) {
    const barsContainer = document.getElementById('custom-chart-bars');
    const titleTextEl   = document.getElementById('chart-title-text');
    if (!barsContainer || !titleTextEl) return;

    const config = STAT_MAPPING[currentStat];
    titleTextEl.textContent = config.title;

    // Trier du plus fort au plus faible, garder le top 5
    const sorted = [...players]
        .sort((a, b) => (b[config.field] ?? 0) - (a[config.field] ?? 0))
        .slice(0, 5);

    barsContainer.innerHTML = '';

    if (sorted.length === 0) {
        barsContainer.innerHTML = '<div style="color: var(--gray); font-style: italic; width:100%; text-align:center;">Aucune statistique disponible</div>';
        return;
    }

    const maxVal = sorted[0][config.field] ?? 0;

    // Lignes de grille (échelle Y) – 5 niveaux
    const CHART_H = 240; // hauteur des barres en px (doit correspondre au CSS)
    const STEPS = 5;
    const chartWrapper = barsContainer.parentElement;

    // Supprimer l'ancienne grille Y si elle existe
    chartWrapper.querySelectorAll('.y-grid-line').forEach(el => el.remove());
    chartWrapper.querySelectorAll('.y-grid-label').forEach(el => el.remove());

    for (let i = 0; i <= STEPS; i++) {
        const ratio = i / STEPS;              // 0 = bas, 1 = haut
        const lineVal = maxVal * ratio;
        const bottomPx = ratio * CHART_H;    // position depuis le bas du wrapper

        // Ligne horizontale
        const line = document.createElement('div');
        line.className = 'y-grid-line';
        line.style.bottom = `${bottomPx}px`;
        chartWrapper.appendChild(line);

        // Label à gauche
        const label = document.createElement('div');
        label.className = 'y-grid-label';
        label.style.bottom = `${bottomPx - 9}px`;
        label.textContent = formatScaleLabel(lineVal, currentStat);
        chartWrapper.appendChild(label);
    }

    // Ordre inversé : le moins bon à gauche, le meilleur à droite
    const displayOrder = [...sorted].reverse();

    displayOrder.forEach((player, index) => {
        const val = player[config.field] ?? 0;
        // % de hauteur par rapport au max (min 4% si val > 0 pour être visible)
        const percent = maxVal > 0 ? Math.max(4, (val / maxVal) * 100) : 0;
        const displayValue = formatStatValueShort(player, currentStat);

        const col = document.createElement('div');
        col.className = 'custom-bar-col';
        col.innerHTML = `
            <div class="bar-value">${displayValue}</div>
            <img class="bar-avatar" src="https://mc-heads.net/avatar/${player.uuid}/40.png" alt="Avatar" onerror="this.src='https://mc-heads.net/avatar/steve/40.png'">
            <div class="bar-track">
                <div class="bar-fill" id="bar-fill-${index}" style="height: 0%; background: ${config.color};"></div>
            </div>
            <div class="bar-name">${escapeHtml(player.minecraft_username)}</div>
        `;
        barsContainer.appendChild(col);

        // Animer la montée avec stagger
        setTimeout(() => {
            const fill = document.getElementById(`bar-fill-${index}`);
            if (fill) fill.style.height = `${percent}%`;
        }, 60 + index * 80);
    });
}

function formatScaleLabel(val, statId) {
    if (statId === 'playtime') {
        const m = Math.floor(val / 60);
        if (m < 60) return `${m}m`;
        return `${(m / 60).toFixed(0)}h`;
    }
    if (statId === 'distance') {
        if (val < 1000) return `${Math.floor(val)}m`;
        return `${(val / 1000).toFixed(1)}km`;
    }
    if (val >= 1000) return `${(val / 1000).toFixed(0)}k`;
    return Math.floor(val);
}

// ── Init ────────────────────────────────────────────────────────

// Chargement initial complet
fetchPlayers(false);

// Auto-refresh silencieux toutes les 5 secondes
setInterval(() => fetchPlayers(true), 5000);
