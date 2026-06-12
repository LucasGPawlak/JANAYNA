/* ===========================================================================
   NOSSA JORNADA — Jogo de plataforma 2D (estilo "Fogo e Água", single player)
   ===========================================================================
   Arquivo único: motor de física, gerenciamento de fases, renderização,
   áudio sintetizado e interface.

   ESTRUTURA DO ARQUIVO:
     1. CONFIGURAÇÕES GERAIS
     2. ÁUDIO (efeitos sonoros e música ambiente sintetizados)
     3. ENTRADA (teclado)
     4. DADOS DAS FASES (platforms, hazards, plataformas móveis, decorações)
     5. PERSONAGEM JOGÁVEL (protagonista)
     6. FUNÇÕES DE DESENHO DE PERSONAGENS/NPCs (placeholders)
     7. FÍSICA E COLISÃO
     8. ATUALIZAÇÃO (update loop)
     9. RENDERIZAÇÃO (render loop)
    10. MÁQUINA DE ESTADOS / TELAS
    11. LOOP PRINCIPAL E INICIALIZAÇÃO
   =========================================================================== */


/* =========================================================================
   1. CONFIGURAÇÕES GERAIS
   ========================================================================= */
const CANVAS_W = 960;
const CANVAS_H = 540;
const GROUND_TOP = 480;     // topo do chão (y)
const GRAVITY = 0.55;
const JUMP_FORCE = -11.5;
const MAX_SPEED = 4.5;
const ACCEL = 0.7;
const FRICTION = 0.82;

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');


/* =========================================================================
   2. ÁUDIO — efeitos sonoros e música ambiente sintetizados (sem arquivos externos)
   ========================================================================= */
let audioCtx = null;
let musicaAtiva = false;
let musicaIntervalId = null;

function getAudioCtx() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  return audioCtx;
}

/**
 * Toca um som curto sintetizado (efeito sonoro).
 * @param {number} freqInicial - frequência inicial em Hz
 * @param {number} freqFinal   - frequência final em Hz (para efeito de "sweep")
 * @param {number} duracao     - duração em segundos
 * @param {string} tipo        - tipo de onda ('sine', 'square', 'triangle', 'sawtooth')
 * @param {number} volume      - volume (0 a 1)
 */
function tocarSom(freqInicial, freqFinal, duracao, tipo = 'sine', volume = 0.18) {
  try {
    const ac = getAudioCtx();
    const osc = ac.createOscillator();
    const gain = ac.createGain();

    osc.type = tipo;
    osc.frequency.setValueAtTime(freqInicial, ac.currentTime);
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(freqFinal, 1),
      ac.currentTime + duracao
    );

    gain.gain.setValueAtTime(volume, ac.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + duracao);

    osc.connect(gain);
    gain.connect(ac.destination);

    osc.start();
    osc.stop(ac.currentTime + duracao);
  } catch (e) {
    // Ambiente sem suporte a Web Audio: falha silenciosamente
  }
}

const Som = {
  pular:        () => tocarSom(330, 660, 0.15, 'square', 0.12),
  colisao:      () => tocarSom(220, 60,  0.30, 'sawtooth', 0.18),
  faseCompleta: () => {
    tocarSom(523, 523, 0.12, 'triangle', 0.15);
    setTimeout(() => tocarSom(659, 659, 0.12, 'triangle', 0.15), 120);
    setTimeout(() => tocarSom(784, 784, 0.20, 'triangle', 0.15), 240);
  },
  jogoCompleto: () => {
    const notas = [523, 659, 784, 1046, 784, 1046];
    notas.forEach((f, i) => setTimeout(() => tocarSom(f, f, 0.25, 'triangle', 0.16), i * 150));
  }
};

/** Música ambiente leve: arpejo lento em loop usando notas sintetizadas */
function alternarMusica() {
  musicaAtiva = !musicaAtiva;
  document.getElementById('btn-musica').textContent = musicaAtiva ? '🔊' : '🔈';

  if (musicaAtiva) {
    const escala = [392, 440, 523, 587, 659]; // escala pentatônica suave
    let i = 0;
    musicaIntervalId = setInterval(() => {
      tocarSom(escala[i % escala.length], escala[i % escala.length], 0.9, 'sine', 0.045);
      i++;
    }, 900);
  } else {
    clearInterval(musicaIntervalId);
  }
}


/* =========================================================================
   3. ENTRADA (teclado)
   ========================================================================= */
const teclas = {
  esquerda: false,
  direita: false,
  pular: false
};

window.addEventListener('keydown', (e) => {
  switch (e.code) {
    case 'ArrowLeft':  teclas.esquerda = true; break;
    case 'ArrowRight': teclas.direita = true; break;
    case 'ArrowUp':
    case 'Space':      teclas.pular = true; e.preventDefault(); break;
  }
});

window.addEventListener('keyup', (e) => {
  switch (e.code) {
    case 'ArrowLeft':  teclas.esquerda = false; break;
    case 'ArrowRight': teclas.direita = false; break;
    case 'ArrowUp':
    case 'Space':      teclas.pular = false; break;
  }
});


/* =========================================================================
   4. DADOS DAS FASES
   ========================================================================= -
   Cada fase é um objeto com:
     - largura: largura total do nível em pixels
     - corFundo: gradiente de céu [corTopo, corBase]
     - plataformas: blocos sólidos estáticos {x,y,w,h,estilo}
     - obstaculos: áreas perigosas — tocar reinicia a fase {x,y,w,h,estilo}
     - moveis: plataformas móveis {x,y,w,h,eixo:'x'|'y',min,max,vel,estilo}
     - decoracoes: elementos visuais de fundo (sem colisão)
     - chegada: {x,y,w,h} — área que conclui a fase
     - npcChegada: função de desenho do NPC ao final da fase (ou null)
   ========================================================================= */

const FASES = [

  /* ----------------------------------------------------------------
     FASE 1 — "O Início da Jornada" (tutorial / dificuldade baixa)
     ---------------------------------------------------------------- */
  {
    nome: 'O Início da Jornada',
    largura: 2600,
    corFundo: ['#8ecae6', '#e0f7ff'],
    plataformas: [
      { x: 0,    y: GROUND_TOP, w: 560,  h: 60, estilo: 'chao' },
      // gap (buraco) de 120px entre 560 e 680
      { x: 680,  y: GROUND_TOP, w: 640,  h: 60, estilo: 'chao' },
      // gap de 120px entre 1320 e 1440
      { x: 1440, y: GROUND_TOP, w: 1160, h: 60, estilo: 'chao' },
      // pequena escada de plataformas flutuantes para variar o ritmo
      { x: 1700, y: 400, w: 120, h: 20, estilo: 'flutuante' },
      { x: 1950, y: 340, w: 100, h: 20, estilo: 'flutuante' }
    ],
    obstaculos: [
      // espinho simples sobre o chão (introdutório)
      { x: 950, y: 460, w: 34, h: 20, estilo: 'espinho' }
    ],
    moveis: [],
    decoracoes: [
      { tipo: 'nuvem', x: 200,  y: 80,  escala: 1.2 },
      { tipo: 'nuvem', x: 700,  y: 130, escala: 0.9 },
      { tipo: 'nuvem', x: 1300, y: 70,  escala: 1.0 },
      { tipo: 'nuvem', x: 1900, y: 120, escala: 1.1 },
      { tipo: 'nuvem', x: 2400, y: 90,  escala: 0.8 }
    ],
    chegada: { x: 2480, y: 420, w: 40, h: 60 },
    npcChegada: desenharLunaMaria
  },

  /* ----------------------------------------------------------------
     FASE 2 — "O Mundo da Logística" (dificuldade média-baixa)
     ---------------------------------------------------------------- */
  {
    nome: 'O Mundo da Logística',
    largura: 3200,
    corFundo: ['#cbd5e1', '#f1f5f9'],
    plataformas: [
      { x: 0,    y: GROUND_TOP, w: 500,  h: 60, estilo: 'chao' },
      // gap de 120px entre 500 e 620
      { x: 620,  y: GROUND_TOP, w: 480,  h: 60, estilo: 'chao' },
      { x: 850,  y: 400, w: 100, h: 20, estilo: 'caixote' },
      // gap largo entre 1100 e 1320 — exige a esteira móvel
      { x: 1320, y: GROUND_TOP, w: 680,  h: 60, estilo: 'chao' },
      { x: 1500, y: 420, w: 90,  h: 20, estilo: 'caixote' },
      { x: 1650, y: 360, w: 90,  h: 20, estilo: 'caixote' },
      { x: 1800, y: 300, w: 90,  h: 20, estilo: 'caixote' },
      // gap de 130px entre 2000 e 2130
      { x: 2130, y: GROUND_TOP, w: 1070, h: 60, estilo: 'chao' }
    ],
    obstaculos: [
      { x: 1100, y: 460, w: 34, h: 20, estilo: 'espinho' },
      { x: 2700, y: 460, w: 34, h: 20, estilo: 'espinho' }
    ],
    moveis: [
      // esteira transportadora horizontal sobre o segundo gap
      { x: 1110, y: 460, w: 100, h: 16, eixo: 'x', min: 1110, max: 1290, vel: 1.2, estilo: 'esteira' },
      // pequeno elevador de paletes (vertical)
      { x: 2400, y: 320, w: 110, h: 18, eixo: 'y', min: 280, max: 460, vel: 0.9, estilo: 'elevador' }
    ],
    decoracoes: [
      { tipo: 'conteiner', x: 300,  y: 380, escala: 1.0 },
      { tipo: 'empilhadeira', x: 1900, y: 420, escala: 1.0 },
      { tipo: 'conteiner', x: 2600, y: 380, escala: 1.2 },
      { tipo: 'placa', x: 1250, y: 200, escala: 1.0, texto: 'ÁREA DE CARGA' }
    ],
    chegada: { x: 3120, y: 420, w: 40, h: 60 },
    npcChegada: null,
    textoDestaque: 'BUNGE'
  },

  /* ----------------------------------------------------------------
     FASE 3 — "Desafios da Vida Real" (dificuldade média)
     ---------------------------------------------------------------- */
  {
    nome: 'Desafios da Vida Real',
    largura: 3600,
    corFundo: ['#ffd6a5', '#fff3e0'],
    plataformas: [
      { x: 0,    y: GROUND_TOP, w: 900,  h: 60, estilo: 'chao' },
      // gap de 130px entre 900 e 1030
      { x: 1030, y: GROUND_TOP, w: 470,  h: 60, estilo: 'chao' },
      { x: 1520, y: 380, w: 90, h: 20, estilo: 'caixapresente' },
      { x: 1650, y: 320, w: 90, h: 20, estilo: 'caixapresente' },
      // gap de 200px entre 1500 e 1700 — exige balões + plataformas elevadas
      { x: 1850, y: GROUND_TOP, w: 650,  h: 60, estilo: 'chao' },
      // gap de 120px entre 2500 e 2620
      { x: 2620, y: GROUND_TOP, w: 980,  h: 60, estilo: 'chao' },
      { x: 2800, y: 420, w: 110, h: 20, estilo: 'mesafesta' },
      { x: 3150, y: 340, w: 100, h: 20, estilo: 'caixapresente' },
      { x: 3300, y: 400, w: 100, h: 20, estilo: 'caixapresente' }
    ],
    obstaculos: [
      { x: 460,  y: 460, w: 50, h: 20, estilo: 'boletos' },
      { x: 2100, y: 460, w: 50, h: 20, estilo: 'boletos' }
    ],
    moveis: [
      // balão que sobe e desce, ligando o chão à plataforma elevada
      { x: 1780, y: 350, w: 70, h: 18, eixo: 'y', min: 260, max: 440, vel: 1.0, estilo: 'balao' },
      { x: 3000, y: 380, w: 70, h: 18, eixo: 'y', min: 300, max: 460, vel: 1.1, estilo: 'balao' }
    ],
    decoracoes: [
      { tipo: 'baloes', x: 250,  y: 150, escala: 1.0 },
      { tipo: 'painelfesta', x: 1200, y: 120, escala: 1.0 },
      { tipo: 'baloes', x: 2300, y: 180, escala: 1.1 },
      { tipo: 'painelfesta', x: 3000, y: 100, escala: 1.0 }
    ],
    chegada: { x: 3520, y: 420, w: 40, h: 60 },
    npcChegada: null,
    textoDestaque: 'REALIZE LUNA'
  },

  /* ----------------------------------------------------------------
     FASE 4 — "A Jornada da Gestação" (fase mais desafiadora)
     ---------------------------------------------------------------- */
  {
    nome: 'A Jornada da Gestação',
    largura: 4000,
    corFundo: ['#1d3557', '#457b9d'],
    plataformas: [
      { x: 0,    y: GROUND_TOP, w: 400,  h: 60, estilo: 'chao' },
      // gap de 140px entre 400 e 540
      { x: 540,  y: GROUND_TOP, w: 360,  h: 60, estilo: 'chao' },
      { x: 1080, y: GROUND_TOP, w: 420,  h: 60, estilo: 'chao' },
      { x: 1250, y: 400, w: 90, h: 20, estilo: 'almofada' },
      { x: 1400, y: 340, w: 90, h: 20, estilo: 'almofada' },
      // gap entre 1500 e 1660
      { x: 1660, y: GROUND_TOP, w: 340,  h: 60, estilo: 'chao' },
      { x: 1850, y: 380, w: 90, h: 20, estilo: 'almofada' },
      // gap entre 2000 e 2150
      { x: 2150, y: GROUND_TOP, w: 450,  h: 60, estilo: 'chao' },
      { x: 2350, y: 400, w: 90, h: 20, estilo: 'mamadeira' },
      // gap entre 2600 e 2760
      { x: 2760, y: GROUND_TOP, w: 400,  h: 60, estilo: 'chao' },
      { x: 2950, y: 360, w: 90, h: 20, estilo: 'mamadeira' },
      { x: 3120, y: 300, w: 90, h: 20, estilo: 'almofada' },
      // gap entre 3160 e 3320
      { x: 3320, y: GROUND_TOP, w: 680,  h: 60, estilo: 'chao' }
    ],
    obstaculos: [
      { x: 700,  y: 460, w: 36, h: 20, estilo: 'despertador' },
      { x: 2280, y: 460, w: 36, h: 20, estilo: 'despertador' },
      { x: 2850, y: 460, w: 36, h: 20, estilo: 'despertador' }
    ],
    moveis: [
      // plataforma "vitamina" horizontal cobrindo o primeiro gap maior
      { x: 900,  y: 440, w: 90, h: 16, eixo: 'x', min: 900,  max: 1080, vel: 1.3, estilo: 'vitamina' },
      // plataforma horizontal sobre o segundo gap
      { x: 1500, y: 430, w: 100, h: 16, eixo: 'x', min: 1500, max: 1660, vel: 1.4, estilo: 'vitamina' },
      // plataforma vertical sobre o terceiro gap (mais difícil — combina eixo y com travessia)
      { x: 2000, y: 360, w: 100, h: 18, eixo: 'y', min: 320, max: 470, vel: 1.5, estilo: 'relogio' },
      // plataforma horizontal final, mais rápida (último gap antes da chegada)
      { x: 3160, y: 420, w: 100, h: 16, eixo: 'x', min: 3160, max: 3320, vel: 1.6, estilo: 'vitamina' }
    ],
    decoracoes: [
      { tipo: 'estrela', x: 150,  y: 80,  escala: 1.0 },
      { tipo: 'lua',    x: 600,  y: 70,  escala: 1.4 },
      { tipo: 'estrela', x: 1100, y: 110, escala: 0.8 },
      { tipo: 'estrela', x: 1700, y: 60,  escala: 1.1 },
      { tipo: 'estrela', x: 2300, y: 90,  escala: 0.9 },
      { tipo: 'estrela', x: 2900, y: 70,  escala: 1.0 },
      { tipo: 'estrela', x: 3500, y: 100, escala: 1.2 }
    ],
    chegada: { x: 3920, y: 420, w: 40, h: 60 },
    npcChegada: desenharCenaFinal
  }
];


/* =========================================================================
   5. PERSONAGEM JOGÁVEL (protagonista)
   ========================================================================= */
const PLAYER_W = 36;
const PLAYER_H = 48;

const player = {
  x: 60,
  y: GROUND_TOP - PLAYER_H,
  w: PLAYER_W,
  h: PLAYER_H,
  vx: 0,
  vy: 0,
  noSolo: false,
  virado: 1 // 1 = direita, -1 = esquerda (para futura animação direcional)
};

/**
 * Desenha o protagonista.
 * --------------------------------------------------------------
 * PLACEHOLDER VISUAL: substituir por sprite/imagem do Personagem 1
 * (protagonista), conforme descrição definida em outro prompt.
 * Para usar uma imagem: carregue-a com `new Image()`, aguarde o
 * evento 'load' e troque o conteúdo desta função por
 * ctx.drawImage(imagemProtagonista, x, y, w, h).
 * --------------------------------------------------------------
 */
function desenharPlayer(x, y) {
  ctx.save();
  // corpo
  ctx.fillStyle = '#e63946';
  ctx.beginPath();
  ctx.roundRect(x, y, player.w, player.h, 8);
  ctx.fill();

  // olhos
  ctx.fillStyle = '#fff';
  const olhoX = player.virado === 1 ? x + player.w - 14 : x + 6;
  ctx.beginPath();
  ctx.arc(olhoX + 4, y + 14, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2b2d42';
  ctx.beginPath();
  ctx.arc(olhoX + 4 + player.virado * 1.5, y + 14, 2.2, 0, Math.PI * 2);
  ctx.fill();

  // boné/topo
  ctx.fillStyle = '#f1faee';
  ctx.fillRect(x + 4, y - 6, player.w - 8, 8);
  ctx.restore();
}


/* =========================================================================
   6. FUNÇÕES DE DESENHO DE PERSONAGENS / NPCs (placeholders)
   ========================================================================= */

/**
 * Luna Maria — Personagem 2 ("Pequena Super-Heroína").
 * --------------------------------------------------------------
 * PLACEHOLDER VISUAL: substituir pela sprite/imagem do Personagem 2
 * (menina, capa vermelha, coroa dourada, vestido azul com estrelas),
 * conforme descrição definida em outro prompt.
 * --------------------------------------------------------------
 */
function desenharLunaMaria(x, y) {
  ctx.save();
  // vestido
  ctx.fillStyle = '#4361ee';
  ctx.beginPath();
  ctx.roundRect(x, y + 14, 30, 30, 6);
  ctx.fill();
  // cabeça
  ctx.fillStyle = '#ffd9b3';
  ctx.beginPath();
  ctx.arc(x + 15, y + 8, 12, 0, Math.PI * 2);
  ctx.fill();
  // marias-chiquinhas
  ctx.fillStyle = '#5a2d0c';
  ctx.beginPath();
  ctx.arc(x + 2, y + 4, 5, 0, Math.PI * 2);
  ctx.arc(x + 28, y + 4, 5, 0, Math.PI * 2);
  ctx.fill();
  // capa vermelha
  ctx.fillStyle = '#e63946';
  ctx.fillRect(x - 4, y + 16, 6, 24);
  // coroa
  ctx.fillStyle = '#ffd60a';
  ctx.beginPath();
  ctx.moveTo(x + 6, y - 2);
  ctx.lineTo(x + 10, y - 10);
  ctx.lineTo(x + 15, y - 2);
  ctx.lineTo(x + 20, y - 10);
  ctx.lineTo(x + 24, y - 2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Aventureiro Veloz — Personagem 3, representando o PAI / marido
 * na cena final da Fase 4.
 * --------------------------------------------------------------
 * PLACEHOLDER VISUAL: substituir pela sprite/imagem do Personagem 3
 * (jovem adulto atlético, uniforme azul-marinho/azul-claro, emblema
 * de estrela prateada), conforme descrição definida em outro prompt.
 * --------------------------------------------------------------
 */
function desenharPai(x, y) {
  ctx.save();
  // corpo / uniforme
  ctx.fillStyle = '#1d3557';
  ctx.beginPath();
  ctx.roundRect(x, y + 10, 34, 38, 8);
  ctx.fill();
  // detalhe azul-claro
  ctx.fillStyle = '#a8dadc';
  ctx.fillRect(x + 6, y + 18, 22, 8);
  // cabeça
  ctx.fillStyle = '#ffd9b3';
  ctx.beginPath();
  ctx.arc(x + 17, y + 2, 13, 0, Math.PI * 2);
  ctx.fill();
  // cabelo castanho volumoso
  ctx.fillStyle = '#6f4518';
  ctx.beginPath();
  ctx.arc(x + 17, y - 5, 13, Math.PI, 0);
  ctx.fill();
  // emblema (estrela prateada)
  ctx.fillStyle = '#e0e1dd';
  ctx.beginPath();
  ctx.arc(x + 17, y + 22, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Maria Cecília — Personagem 4 (ainda não detalhado visualmente).
 * --------------------------------------------------------------
 * PLACEHOLDER GENÉRICO: este é um marcador temporário (silhueta
 * neutra com "?") até que a descrição visual de Maria Cecília seja
 * fornecida em outro prompt. Substituir esta função inteira pela
 * versão definitiva quando a descrição estiver disponível.
 * --------------------------------------------------------------
 */
function desenharMariaCecilia(x, y) {
  ctx.save();
  ctx.fillStyle = '#adb5bd';
  ctx.beginPath();
  ctx.roundRect(x, y + 10, 30, 34, 8);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x + 15, y + 4, 11, 0, Math.PI * 2);
  ctx.fill();
  // marcador "?"
  ctx.fillStyle = '#495057';
  ctx.font = 'bold 16px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('?', x + 15, y + 10);
  ctx.restore();
}

/** Carrinho de bebê — elemento decorativo da cena final */
function desenharCarrinhoDeBebe(x, y) {
  ctx.save();
  ctx.strokeStyle = '#6c757d';
  ctx.lineWidth = 3;
  // alça
  ctx.beginPath();
  ctx.moveTo(x + 28, y);
  ctx.lineTo(x + 40, y - 14);
  ctx.stroke();
  // corpo do carrinho
  ctx.fillStyle = '#ffb703';
  ctx.beginPath();
  ctx.moveTo(x, y + 4);
  ctx.lineTo(x + 32, y + 4);
  ctx.lineTo(x + 26, y + 24);
  ctx.lineTo(x + 6, y + 24);
  ctx.closePath();
  ctx.fill();
  // capota
  ctx.beginPath();
  ctx.arc(x + 8, y + 2, 10, Math.PI, Math.PI * 1.5);
  ctx.fill();
  // rodas
  ctx.fillStyle = '#2b2d42';
  ctx.beginPath();
  ctx.arc(x + 8, y + 28, 5, 0, Math.PI * 2);
  ctx.arc(x + 24, y + 28, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Cena final da Fase 4: reúne Luna Maria, o pai (Aventureiro Veloz),
 * Maria Cecília (placeholder) e o carrinho de bebê, formando a
 * cena de família ao lado da linha de chegada.
 */
function desenharCenaFinal(x, y) {
  desenharCarrinhoDeBebe(x - 70, y + 14);
  desenharLunaMaria(x - 10, y);
  desenharPai(x + 35, y - 4);
  desenharMariaCecilia(x + 80, y);
}


/* =========================================================================
   7. FÍSICA E COLISÃO
   ========================================================================= */

/** Retorna true se dois retângulos {x,y,w,h} se sobrepõem */
function colidem(a, b) {
  return a.x < b.x + b.w &&
         a.x + a.w > b.x &&
         a.y < b.y + b.h &&
         a.y + a.h > b.y;
}

/**
 * Aplica entrada do jogador, gravidade e resolve colisões com
 * plataformas estáticas e móveis. Eixos resolvidos separadamente
 * (primeiro X, depois Y) para evitar "travamentos" em cantos.
 */
function atualizarFisicaJogador(fase, moveisAtuais) {
  // --- Movimento horizontal ---
  if (teclas.esquerda) {
    player.vx -= ACCEL;
    player.virado = -1;
  } else if (teclas.direita) {
    player.vx += ACCEL;
    player.virado = 1;
  } else {
    player.vx *= FRICTION;
    if (Math.abs(player.vx) < 0.05) player.vx = 0;
  }
  player.vx = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, player.vx));

  // --- Pulo ---
  if (teclas.pular && player.noSolo) {
    player.vy = JUMP_FORCE;
    player.noSolo = false;
    Som.pular();
  }

  // --- Gravidade ---
  player.vy += GRAVITY;
  if (player.vy > 16) player.vy = 16; // limite de velocidade de queda

  const solidos = [...fase.plataformas, ...moveisAtuais];

  // --- Resolver eixo X ---
  player.x += player.vx;
  player.x = Math.max(0, Math.min(player.x, fase.largura - player.w));
  for (const s of solidos) {
    if (colidem(player, s)) {
      if (player.vx > 0) {
        player.x = s.x - player.w;
      } else if (player.vx < 0) {
        player.x = s.x + s.w;
      }
      player.vx = 0;
    }
  }

  // --- Resolver eixo Y ---
  player.noSolo = false;
  player.y += player.vy;
  for (const s of solidos) {
    if (colidem(player, s)) {
      if (player.vy > 0) {
        // caindo sobre a plataforma
        player.y = s.y - player.h;
        player.vy = 0;
        player.noSolo = true;

        // se a plataforma for móvel no eixo X, acompanhar seu movimento
        if (s.eixo === 'x' && s._delta) {
          player.x += s._delta;
        }
      } else if (player.vy < 0) {
        // batendo a cabeça por baixo de uma plataforma
        player.y = s.y + s.h;
        player.vy = 0;
      }
    }
  }
}

/**
 * Atualiza posição das plataformas móveis com base em oscilação senoidal,
 * calculando também o deslocamento (_delta) deste frame para que o
 * jogador possa "andar" sobre plataformas horizontais.
 */
function atualizarMoveis(fase, tempo) {
  return fase.moveis.map((m) => {
    const amplitude = (m.max - m.min) / 2;
    const centro = (m.max + m.min) / 2;
    const novoValor = centro + amplitude * Math.sin(tempo * 0.001 * m.vel);

    const copia = { ...m };
    if (m.eixo === 'x') {
      const anterior = m._atual !== undefined ? m._atual : novoValor;
      copia.x = novoValor;
      copia._delta = novoValor - anterior;
    } else {
      copia.y = novoValor;
    }
    m._atual = novoValor; // memoriza para o próximo frame
    return copia;
  });
}


/* =========================================================================
   8. ATUALIZAÇÃO (update loop)
   ========================================================================= */
const estadoJogo = {
  tela: 'inicial',     // 'inicial' | 'jogando' | 'faseCompleta' | 'final'
  faseAtual: 0,
  tentativas: 0,
  camX: 0,
  tempo: 0,
  transicao: 0,        // 0..1 — usado para fade in/out entre fases
  transicaoDirecao: 0  // -1 (saindo), 0 (nenhuma), 1 (entrando)
};

/** Reposiciona o jogador no início da fase atual (checkpoint único) */
function reiniciarJogadorNaFase() {
  player.x = 60;
  player.y = GROUND_TOP - PLAYER_H;
  player.vx = 0;
  player.vy = 0;
}

/** Verifica colisão com obstáculos/queda e reinicia a fase se necessário */
function verificarPerigo(fase) {
  let perigo = false;

  for (const o of fase.obstaculos) {
    if (colidem(player, o)) perigo = true;
  }
  // cair em um buraco (fora do chão, abaixo da tela)
  if (player.y > CANVAS_H) perigo = true;

  if (perigo) {
    estadoJogo.tentativas++;
    document.getElementById('hud-tentativas').textContent = estadoJogo.tentativas;
    Som.colisao();
    reiniciarJogadorNaFase();
  }
}

/** Verifica se o jogador alcançou a linha de chegada da fase */
function verificarChegada(fase) {
  if (colidem(player, fase.chegada)) {
    Som.faseCompleta();
    mostrarTelaFaseCompleta();
  }
}

function update(dt) {
  if (estadoJogo.tela !== 'jogando') return;

  const fase = FASES[estadoJogo.faseAtual];
  estadoJogo.tempo += dt;

  const moveisAtuais = atualizarMoveis(fase, estadoJogo.tempo);
  atualizarFisicaJogador(fase, moveisAtuais);
  fase._moveisAtuais = moveisAtuais; // usado também na renderização

  verificarPerigo(fase);
  verificarChegada(fase);

  // câmera segue o jogador, limitada às bordas do nível
  const metade = CANVAS_W / 2;
  estadoJogo.camX = Math.max(0, Math.min(player.x - metade, fase.largura - CANVAS_W));
}


/* =========================================================================
   9. RENDERIZAÇÃO (render loop)
   ========================================================================= */

/** Desenha o céu em gradiente */
function desenharFundo(fase) {
  const grad = ctx.createLinearGradient(0, 0, 0, CANVAS_H);
  grad.addColorStop(0, fase.corFundo[0]);
  grad.addColorStop(1, fase.corFundo[1]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
}

/** Desenha elementos decorativos de fundo com efeito parallax */
function desenharDecoracoes(fase) {
  const PARALLAX = 0.4;
  for (const d of fase.decoracoes) {
    const x = d.x - estadoJogo.camX * PARALLAX;
    const y = d.y;
    if (x < -200 || x > CANVAS_W + 200) continue;

    ctx.save();
    switch (d.tipo) {
      case 'nuvem':
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.beginPath();
        ctx.arc(x, y, 24 * d.escala, 0, Math.PI * 2);
        ctx.arc(x + 26 * d.escala, y + 6, 18 * d.escala, 0, Math.PI * 2);
        ctx.arc(x - 26 * d.escala, y + 8, 16 * d.escala, 0, Math.PI * 2);
        ctx.fill();
        break;

      case 'conteiner':
        ctx.fillStyle = '#fb8500';
        ctx.fillRect(x, y, 90 * d.escala, 80 * d.escala);
        ctx.fillStyle = '#e85d04';
        for (let i = 1; i < 4; i++) {
          ctx.fillRect(x, y + i * 20 * d.escala, 90 * d.escala, 2);
        }
        break;

      case 'empilhadeira':
        ctx.fillStyle = '#ffb703';
        ctx.fillRect(x, y, 60 * d.escala, 30 * d.escala);
        ctx.fillStyle = '#2b2d42';
        ctx.fillRect(x + 50 * d.escala, y - 40 * d.escala, 8, 70 * d.escala);
        ctx.beginPath();
        ctx.arc(x + 12 * d.escala, y + 34 * d.escala, 8, 0, Math.PI * 2);
        ctx.arc(x + 48 * d.escala, y + 34 * d.escala, 8, 0, Math.PI * 2);
        ctx.fill();
        break;

      case 'placa':
        ctx.fillStyle = '#fff';
        ctx.fillRect(x, y, 160, 36);
        ctx.strokeStyle = '#2b2d42';
        ctx.strokeRect(x, y, 160, 36);
        ctx.fillStyle = '#2b2d42';
        ctx.font = 'bold 14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(d.texto, x + 80, y + 23);
        break;

      case 'baloes':
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = ['#e63946', '#4361ee', '#ffd60a'][i];
          ctx.beginPath();
          ctx.ellipse(x + i * 22, y + (i % 2) * 10, 14, 18, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        break;

      case 'painelfesta':
        ctx.fillStyle = '#f72585';
        ctx.fillRect(x, y, 140, 60);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 16px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('🎉 FESTA 🎉', x + 70, y + 35);
        break;

      case 'estrela':
        ctx.fillStyle = '#ffd60a';
        desenharEstrela(x, y, 5, 10 * d.escala, 4 * d.escala);
        break;

      case 'lua':
        ctx.fillStyle = '#f1faee';
        ctx.beginPath();
        ctx.arc(x, y, 30 * d.escala, 0, Math.PI * 2);
        ctx.fill();
        break;
    }
    ctx.restore();
  }
}

/** Desenha uma estrela de N pontas (usado na Fase 4 e no confete) */
function desenharEstrela(cx, cy, pontas, raioExt, raioInt) {
  let rot = (Math.PI / 2) * 3;
  const passo = Math.PI / pontas;
  ctx.beginPath();
  ctx.moveTo(cx, cy - raioExt);
  for (let i = 0; i < pontas; i++) {
    let x = cx + Math.cos(rot) * raioExt;
    let y = cy + Math.sin(rot) * raioExt;
    ctx.lineTo(x, y);
    rot += passo;
    x = cx + Math.cos(rot) * raioInt;
    y = cy + Math.sin(rot) * raioInt;
    ctx.lineTo(x, y);
    rot += passo;
  }
  ctx.closePath();
  ctx.fill();
}

/** Desenha uma plataforma estática de acordo com seu estilo temático */
function desenharPlataforma(p) {
  const x = p.x - estadoJogo.camX;
  if (x + p.w < 0 || x > CANVAS_W) return;

  switch (p.estilo) {
    case 'chao':
      ctx.fillStyle = '#606c38';
      ctx.fillRect(x, p.y, p.w, p.h);
      ctx.fillStyle = '#8bc34a';
      ctx.fillRect(x, p.y, p.w, 8);
      break;

    case 'flutuante':
      ctx.fillStyle = '#a3cef1';
      ctx.fillRect(x, p.y, p.w, p.h);
      ctx.fillStyle = '#fff';
      ctx.fillRect(x, p.y, p.w, 4);
      break;

    case 'caixote':
      ctx.fillStyle = '#b08968';
      ctx.fillRect(x, p.y, p.w, p.h);
      ctx.strokeStyle = '#7f5539';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 2, p.y + 2, p.w - 4, p.h - 4);
      break;

    case 'caixapresente':
      ctx.fillStyle = '#f72585';
      ctx.fillRect(x, p.y, p.w, p.h);
      ctx.fillStyle = '#ffd60a';
      ctx.fillRect(x + p.w / 2 - 3, p.y, 6, p.h);
      ctx.fillRect(x, p.y + p.h / 2 - 3, p.w, 6);
      break;

    case 'mesafesta':
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x, p.y, p.w, p.h);
      ctx.fillStyle = '#f72585';
      for (let i = 0; i < p.w; i += 14) {
        ctx.fillRect(x + i, p.y, 7, 6);
      }
      break;

    case 'almofada':
      ctx.fillStyle = '#bde0fe';
      ctx.beginPath();
      ctx.roundRect(x, p.y, p.w, p.h, 10);
      ctx.fill();
      break;

    case 'mamadeira':
      ctx.fillStyle = '#caf0f8';
      ctx.fillRect(x, p.y, p.w, p.h);
      ctx.fillStyle = '#90e0ef';
      ctx.fillRect(x, p.y, p.w, p.h / 2);
      break;

    default:
      ctx.fillStyle = '#606c38';
      ctx.fillRect(x, p.y, p.w, p.h);
  }
}

/** Desenha um obstáculo perigoso de acordo com seu estilo */
function desenharObstaculo(o) {
  const x = o.x - estadoJogo.camX;
  if (x + o.w < 0 || x > CANVAS_W) return;

  switch (o.estilo) {
    case 'espinho':
      ctx.fillStyle = '#d62828';
      for (let i = 0; i < o.w; i += 12) {
        ctx.beginPath();
        ctx.moveTo(x + i, o.y + o.h);
        ctx.lineTo(x + i + 6, o.y);
        ctx.lineTo(x + i + 12, o.y + o.h);
        ctx.closePath();
        ctx.fill();
      }
      break;

    case 'boletos':
      ctx.fillStyle = '#ffba08';
      ctx.fillRect(x, o.y, o.w, o.h);
      ctx.strokeStyle = '#d62828';
      ctx.lineWidth = 2;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(x + 4, o.y + 4 + i * 5);
        ctx.lineTo(x + o.w - 4, o.y + 4 + i * 5);
        ctx.stroke();
      }
      break;

    case 'despertador':
      ctx.fillStyle = '#e63946';
      ctx.beginPath();
      ctx.arc(x + o.w / 2, o.y + o.h / 2, o.w / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2b2d42';
      ctx.beginPath();
      ctx.arc(x + o.w / 2 - 5, o.y - 2, 4, 0, Math.PI * 2);
      ctx.arc(x + o.w / 2 + 5, o.y - 2, 4, 0, Math.PI * 2);
      ctx.fill();
      break;

    default:
      ctx.fillStyle = '#d62828';
      ctx.fillRect(x, o.y, o.w, o.h);
  }
}

/** Desenha uma plataforma móvel de acordo com seu estilo */
function desenharMovel(m) {
  const x = m.x - estadoJogo.camX;
  if (x + m.w < 0 || x > CANVAS_W) return;

  switch (m.estilo) {
    case 'esteira':
      ctx.fillStyle = '#495057';
      ctx.fillRect(x, m.y, m.w, m.h);
      ctx.fillStyle = '#ced4da';
      for (let i = 0; i < m.w; i += 10) {
        ctx.fillRect(x + ((i + estadoJogo.tempo * 0.05) % m.w), m.y, 4, m.h);
      }
      break;

    case 'elevador':
      ctx.fillStyle = '#8d99ae';
      ctx.fillRect(x, m.y, m.w, m.h);
      ctx.strokeStyle = '#2b2d42';
      ctx.strokeRect(x, m.y, m.w, m.h);
      break;

    case 'balao':
      ctx.fillStyle = '#f72585';
      ctx.beginPath();
      ctx.ellipse(x + m.w / 2, m.y + m.h / 2 - 6, m.w / 2, m.h, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#9d0208';
      ctx.beginPath();
      ctx.moveTo(x + m.w / 2, m.y + m.h + 6);
      ctx.lineTo(x + m.w / 2, m.y + m.h + 14);
      ctx.stroke();
      break;

    case 'vitamina':
      ctx.fillStyle = '#90be6d';
      ctx.beginPath();
      ctx.roundRect(x, m.y, m.w, m.h, 8);
      ctx.fill();
      break;

    case 'relogio':
      ctx.fillStyle = '#f4a261';
      ctx.beginPath();
      ctx.roundRect(x, m.y, m.w, m.h, 8);
      ctx.fill();
      ctx.fillStyle = '#2b2d42';
      ctx.beginPath();
      ctx.arc(x + m.w / 2, m.y + m.h / 2, 5, 0, Math.PI * 2);
      ctx.fill();
      break;

    default:
      ctx.fillStyle = '#8d99ae';
      ctx.fillRect(x, m.y, m.w, m.h);
  }
}

/** Desenha a bandeira/marco de chegada da fase */
function desenharChegada(fase) {
  const c = fase.chegada;
  const x = c.x - estadoJogo.camX;
  if (x + c.w < -50 || x > CANVAS_W + 50) return;

  ctx.fillStyle = '#2b2d42';
  ctx.fillRect(x + c.w / 2 - 2, c.y - 60, 4, 120);
  ctx.fillStyle = '#ffd60a';
  ctx.beginPath();
  ctx.moveTo(x + c.w / 2 + 2, c.y - 60);
  ctx.lineTo(x + c.w / 2 + 36, c.y - 48);
  ctx.lineTo(x + c.w / 2 + 2, c.y - 36);
  ctx.closePath();
  ctx.fill();

  // NPC ao final da fase, se houver
  if (fase.npcChegada) {
    fase.npcChegada(x + c.w + 20, c.y - 38);
  }
}

function render() {
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

  if (estadoJogo.tela === 'jogando' || estadoJogo.tela === 'faseCompleta') {
    const fase = FASES[estadoJogo.faseAtual];

    desenharFundo(fase);
    desenharDecoracoes(fase);

    for (const p of fase.plataformas) desenharPlataforma(p);
    for (const o of fase.obstaculos) desenharObstaculo(o);

    const moveisAtuais = fase._moveisAtuais || fase.moveis;
    for (const m of moveisAtuais) desenharMovel(m);

    desenharChegada(fase);

    desenharPlayer(player.x - estadoJogo.camX, player.y);

    // efeito de fade entre fases
    if (estadoJogo.transicao > 0) {
      ctx.fillStyle = `rgba(0,0,0,${estadoJogo.transicao})`;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    }
  }

  if (estadoJogo.tela === 'final') {
    desenharFundoFinal();
    desenharConfetes();
  }
}

/** Fundo simples e estilizado para a tela final (atrás do overlay HTML) */
function desenharFundoFinal() {
  const grad = ctx.createLinearGradient(0, 0, 0, CANVAS_H);
  grad.addColorStop(0, '#ffafcc');
  grad.addColorStop(1, '#fefae0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
}


/* ---- Confete da tela final --------------------------------------- */
let confetes = [];
function criarConfetes() {
  confetes = [];
  const cores = ['#e63946', '#ffd60a', '#4361ee', '#90be6d', '#f72585'];
  for (let i = 0; i < 120; i++) {
    confetes.push({
      x: Math.random() * CANVAS_W,
      y: Math.random() * -CANVAS_H,
      vy: 1 + Math.random() * 3,
      vx: (Math.random() - 0.5) * 2,
      tamanho: 4 + Math.random() * 6,
      cor: cores[Math.floor(Math.random() * cores.length)],
      rot: Math.random() * Math.PI
    });
  }
}

function desenharConfetes() {
  for (const c of confetes) {
    c.y += c.vy;
    c.x += c.vx;
    c.rot += 0.05;
    if (c.y > CANVAS_H) {
      c.y = -10;
      c.x = Math.random() * CANVAS_W;
    }
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.rot);
    ctx.fillStyle = c.cor;
    ctx.fillRect(-c.tamanho / 2, -c.tamanho / 2, c.tamanho, c.tamanho);
    ctx.restore();
  }
}


/* =========================================================================
   10. MÁQUINA DE ESTADOS / TELAS
   ========================================================================= */

const elTelaInicial      = document.getElementById('tela-inicial');
const elTelaFaseCompleta = document.getElementById('tela-fase-completa');
const elTelaFinal        = document.getElementById('tela-final');
const elHudFase          = document.getElementById('hud-fase');
const elTituloFaseCompleta   = document.getElementById('titulo-fase-completa');
const elConteudoFaseCompleta = document.getElementById('conteudo-fase-completa');

function iniciarJogo() {
  estadoJogo.faseAtual = 0;
  estadoJogo.tentativas = 0;
  estadoJogo.tela = 'jogando';
  document.getElementById('hud-tentativas').textContent = 0;
  elHudFase.textContent = '1';
  carregarFase(0);
  elTelaInicial.classList.add('escondido');
}

function carregarFase(indice) {
  estadoJogo.faseAtual = indice;
  estadoJogo.tempo = 0;
  reiniciarJogadorNaFase();
  // reinicia memória de posição das plataformas móveis
  FASES[indice].moveis.forEach((m) => delete m._atual);
}

/** Exibe a tela de transição (NPC/texto de destaque) ao concluir uma fase */
function mostrarTelaFaseCompleta() {
  estadoJogo.tela = 'faseCompleta';
  const fase = FASES[estadoJogo.faseAtual];

  elTituloFaseCompleta.textContent = `Fase ${estadoJogo.faseAtual + 1} concluída!`;

  let html = '';
  if (estadoJogo.faseAtual === 0) {
    html = '<p>Luna Maria está te esperando no final do caminho. E como sempre, essa princesa sempre estará lá, chamando por "mamãezinha"</p>';
  } else if (fase.textoDestaque) {
    html = `<div class="palavra-destaque">${fase.textoDestaque}</div>`;
    if (estadoJogo.faseAtual === 1) {
      html += '<p>A sua trajetória profissional me enche de orgulho. Não me canso de falar como você é incrível.</p>';
    } else if (estadoJogo.faseAtual === 2) {
      html += '<p>Cada item de decoração, cada lembrancinha, feita da única forma que você sabe fazer as coisas:  COM PERFEIÇÃO!!!.</p>';
    }
  } else if (estadoJogo.faseAtual === 3) {
    html = '<p>A jornada da gestação é concluída — e toda a família está reunida para celebrar!</p>';
  }

  elConteudoFaseCompleta.innerHTML = html;
  elTelaFaseCompleta.classList.remove('escondido');

  const btn = document.getElementById('btn-proxima-fase');
  btn.textContent = (estadoJogo.faseAtual === FASES.length - 1) ? 'Ver final' : 'Próxima fase';
}

function avancarFase() {
  elTelaFaseCompleta.classList.add('escondido');

  if (estadoJogo.faseAtual === FASES.length - 1) {
    mostrarTelaFinal();
    return;
  }

  // fade simples entre fases
  estadoJogo.transicao = 1;
  estadoJogo.tela = 'jogando';
  const proximaFase = estadoJogo.faseAtual + 1;

  const fadeOut = setInterval(() => {
    estadoJogo.transicao -= 0.08;
    if (estadoJogo.transicao <= 0) {
      estadoJogo.transicao = 0;
      clearInterval(fadeOut);
    }
  }, 16);

  carregarFase(proximaFase);
  elHudFase.textContent = String(proximaFase + 1);
  estadoJogo.transicao = 1;
}

function mostrarTelaFinal() {
  estadoJogo.tela = 'final';
  criarConfetes();
  Som.jogoCompleto();
  elTelaFinal.classList.remove('escondido');
}

function reiniciarTudo() {
  elTelaFinal.classList.add('escondido');
  elTelaInicial.classList.remove('escondido');
  estadoJogo.tela = 'inicial';
}


/* =========================================================================
   11. LOOP PRINCIPAL E INICIALIZAÇÃO
   ========================================================================= */
let ultimoTempo = 0;
function loop(tempoAtual) {
  const dt = tempoAtual - ultimoTempo;
  ultimoTempo = tempoAtual;

  update(dt || 16);
  render();

  requestAnimationFrame(loop);
}

// Eventos da interface
document.getElementById('btn-iniciar').addEventListener('click', iniciarJogo);
document.getElementById('btn-proxima-fase').addEventListener('click', avancarFase);
document.getElementById('btn-reiniciar').addEventListener('click', reiniciarTudo);
document.getElementById('btn-musica').addEventListener('click', alternarMusica);

// Inicia o loop de renderização (a tela inicial cobre o canvas até "Iniciar")
requestAnimationFrame(loop);
