// server.js — Chatbot LM 2 Rodas — (Persistência em atendimentos.json)
// Requisitos: Node.js >= 18
// Instalar: npm install express whatsapp-web.js qrcode-terminal dotenv winston

const fs = require("fs");
const path = require("path");
const express = require("express");
const qrcode = require("qrcode-terminal");
const { Client, LocalAuth } = require("whatsapp-web.js");
const dotenv = require("dotenv");
const winston = require("winston");

dotenv.config();

// ============================================================================
// CONFIGS DE ARQUIVOS E DIRETÓRIOS
// ============================================================================

const DATA_DIR = path.join(__dirname, "data");
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);

const ATENDIMENTOS_FILE = path.join(DATA_DIR, "atendimentos.json");
const LOGS_DIR = path.join(__dirname, "logs");
if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR);

// ============================================================================
// LOGGER (Winston)
// ============================================================================

const logger = winston.createLogger({
  level: "info",
  format: winston.format.combine(
    winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
    winston.format.printf(({ level, message, timestamp }) => `${timestamp} [${level.toUpperCase()}] ${message}`)
  ),
  transports: [
    new winston.transports.Console(),
    new winston.transports.File({ filename: path.join(LOGS_DIR, "bot.log") }),
  ],
});

// ============================================================================
// PERSISTÊNCIA: atendimentos.json
// ============================================================================

let atendimentos = {}; // chave = número (ex: '5511999999999@c.us')

function loadAtendimentos() {
  try {
    if (fs.existsSync(ATENDIMENTOS_FILE)) {
      const raw = fs.readFileSync(ATENDIMENTOS_FILE, "utf8");
      atendimentos = JSON.parse(raw || "{}");
    } else {
      atendimentos = {};
    }
  } catch (err) {
    logger.error(`Erro ao carregar atendimentos.json: ${err.message}`);
    atendimentos = {};
  }
}
loadAtendimentos();

function saveAtendimentos() {
  try {
    fs.writeFileSync(ATENDIMENTOS_FILE, JSON.stringify(atendimentos, null, 2));
  } catch (err) {
    logger.error(`Erro ao salvar atendimentos.json: ${err.message}`);
  }
}

// Auto-save a cada 8 segundos
setInterval(saveAtendimentos, 8000);

// ============================================================================
// FUNÇÕES DE CONTROLE DE ATENDIMENTOS
// ============================================================================

function ensureAtendimento(user) {
  atendimentos[user] = atendimentos[user] || {
    state: "idle", // idle | aguardando_cnpj | aguardando_segmento | aguardando_cidade | chamado_aberto | aguardando_cnpj_carrinho
    data: {},
    ultimoContato: null,
    criadoEm: Date.now()
  };
  return atendimentos[user];
}

function abrirChamado(user) {
  const a = ensureAtendimento(user);
  a.state = "chamado_aberto";
  a.ultimoContato = Date.now();
  a.criadoEm = a.criadoEm || Date.now();
  saveAtendimentos();
}

function fecharChamado(user) {
  if (atendimentos[user]) {
    delete atendimentos[user];
    saveAtendimentos();
  }
}

function setState(user, state) {
  const a = ensureAtendimento(user);
  a.state = state;
  a.ultimoContato = Date.now();
  saveAtendimentos();
}

function getState(user) {
  return atendimentos[user]?.state || "idle";
}

function updateData(user, obj) {
  const a = ensureAtendimento(user);
  a.data = { ...a.data, ...obj };
  a.ultimoContato = Date.now();
  saveAtendimentos();
}

function getData(user) {
  return atendimentos[user]?.data || {};
}

// ============================================================================
// VALIDAÇÃO DE CNPJ
// ============================================================================

function validarCNPJ(cnpj) {
  if (!cnpj) return false;
  cnpj = cnpj.replace(/[^\d]/g, "");
  if (cnpj.length !== 14) return false;
  if (/^(\d)\1+$/.test(cnpj)) return false;

  let t = cnpj.length - 2;
  let n = cnpj.substring(0, t);
  let d = cnpj.substring(t);
  let s = 0;
  let pos = t - 7;

  for (let i = t; i >= 1; i--) {
    s += n.charAt(t - i) * pos--;
    if (pos < 2) pos = 9;
  }

  let r = s % 11 < 2 ? 0 : 11 - (s % 11);
  if (r != d.charAt(0)) return false;

  t++;
  n = cnpj.substring(0, t);
  s = 0;
  pos = t - 7;

  for (let i = t; i >= 1; i--) {
    s += n.charAt(t - i) * pos--;
    if (pos < 2) pos = 9;
  }

  r = s % 11 < 2 ? 0 : 11 - (s % 11);
  return r == d.charAt(1);
}

// ============================================================================
// DETECÇÃO DE INTENÇÃO
// ============================================================================

function detectIntent(text) {
  const t = (text || "").toLowerCase();

  if (/carrinho|sumiu|apagou|perdi|desapareceu/.test(t)) return "carrinho";
  if (/cadastro|cadastrar|abrir conta|quero me cadastrar/.test(t)) return "cadastro";
  if (/garantia|sac|troca|reclama|defeito/.test(t)) return "sac";
  if (/portal|lmmoto|lmbike|site/.test(t)) return "portal";
  if (/suporte|ajuda|humano|atendente/.test(t)) return "suporte";
  if (/menu|opcoes|inicio|voltar/.test(t)) return "menu";

  return null;
}

// ============================================================================
// TEXTOS DO BOT
// ============================================================================

function menuText() {
  return (
    "👋 Bem-vindo ao *atendimento LM 2 Rodas*!\n\n" +
    "Escolha uma opção:\n\n" +
    "1️⃣ Cadastro\n" +
    "2️⃣ Carrinho sumiu\n" +
    "3️⃣ SAC / Garantia\n" +
    "4️⃣ Portal LM\n" +
    "5️⃣ Suporte humano\n" +
    "6️⃣ Encerrar atendimento\n\n" +
    "Digite *menu* para reiniciar."
  );
}

const mensagemFeedback = (
  "🎯 Sua opinião vale ouro!\n" +
  "💬 Avaliação rápida e importante sobre nosso suporte de TI!\n\n" +
  "🚀 Com apenas 2 perguntinhas (leva menos de 30 segundos), você nos ajuda a melhorar cada vez mais nosso atendimento!\n\n" +
  "📌 Clique aqui para responder:\n" +
  "👉 https://forms.office.com/r/Ve9WQx9sZe\n\n" +
  "💡 Sua resposta faz toda a diferença!\n\n" +
  "🙏 Muito obrigado! Que Deus abençoe seu dia e ilumine seu trabalho!\n" +
  "— Equipe de Suporte de TI"
);

const mensagemAutoClose = (
  "Olá! 😊\n\n" +
  "Como não tivemos mais retorno, vamos encerrar este atendimento por agora.\n" +
  "Mas fique à vontade para nos chamar quando quiser — estaremos sempre por aqui pra te ajudar! ⚓\n\n" +
  "Ah, sua opinião é super importante pra gente!\n" +
  "Se puder, clica no link abaixo e nos conta como foi sua experiência:\n" +
  "👉 https://forms.office.com/r/Ve9WQx9sZe\n\n" +
  "Tenha um excelente dia e até breve! 🌞✨"
);

// ============================================================================
// DETECÇÃO DE FRASES DE ENCERRAMENTO DO ATENDENTE
// ============================================================================

function detectEncerramentoAtendente(text) {
  const t = (text || "").toLowerCase().trim();
  
  // Frases naturais comuns de encerramento
  const frasesEncerramento = [
    /\bpor\s+nada\b/i,
    /\bobrigado\b/i,
    /\bat[eé]\s+mais\b/i,
    /\bat[eé]\s+logo\b/i,
    /\bqualquer\s+coisa\s+[eé]\s+s[oó]\s+chamar\b/i,
    /\b[eé]\s+s[oó]\s+chamar\b/i,
    /\bfica\s+[aà]\s+vontade\b/i,
    /\bum\s+bom\s+dia\b/i,
    /\bboa\s+tarde\b/i,
    /\bboa\s+noite\b/i,
    /\btenha\s+um\s+[oó]timo\b/i,
    /\bprecisando\s+estamos\s+aqui\b/i
  ];

  return frasesEncerramento.some(regex => regex.test(t));
}

// ============================================================================
// FUNÇÃO AUXILIAR: NORMALIZAR NÚMERO DE TELEFONE
// ============================================================================

function normalizarNumero(numero) {
  // Remove tudo que não é dígito
  let digitos = numero.replace(/\D/g, "");
  
  // Se não começar com 55 e tiver 11-13 dígitos, adiciona 55
  if (digitos.length >= 11 && digitos.length <= 13 && !digitos.startsWith("55")) {
    digitos = "55" + digitos;
  }
  
  // Adiciona @c.us se não tiver
  if (!digitos.endsWith("@c.us")) {
    return digitos + "@c.us";
  }
  
  return digitos;
}

// ============================================================================
// WHATSAPP CLIENT
// ============================================================================

const client = new Client({
  authStrategy: new LocalAuth({ clientId: "lm2rodas-bot" }),
  puppeteer: {
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  },
});

client.on("qr", qr => {
  logger.info("QR Code recebido. Escaneie com seu WhatsApp:");
  qrcode.generate(qr, { small: true });
});

client.on("ready", () => {
  logger.info("🚀 Bot pronto e conectado ao WhatsApp!");
});

client.on("disconnected", (reason) => {
  logger.warn(`Bot desconectado: ${reason}`);
});

// ============================================================================
// AUTO-CLOSE POR INATIVIDADE (1 hora)
// ============================================================================

const LIMITE_MS = 60 * 60 * 1000; // 1 hora

setInterval(async () => {
  try {
    const agora = Date.now();
    for (const numero of Object.keys(atendimentos)) {
      const info = atendimentos[numero];
      if (!info) continue;

      // Auto-close apenas para chamados abertos (atendimento humano) após 1h de inatividade
      if (info.state === "chamado_aberto" && info.ultimoContato && (agora - info.ultimoContato > LIMITE_MS)) {
        logger.info(`Auto-closing atendimento para ${numero} por inatividade (>1h).`);

        try {
          await client.sendMessage(numero, mensagemAutoClose);
        } catch (err) {
          logger.warn(`Falha ao enviar auto-close para ${numero}: ${err.message}`);
        }
        
        delete atendimentos[numero];
        saveAtendimentos();
      }
    }
  } catch (err) {
    logger.error(`Erro no auto-close checker: ${err.message}`);
  }
}, 60 * 1000); // Executa a cada 1 minuto

// ============================================================================
// HANDLER PRINCIPAL: MENSAGENS RECEBIDAS
// ============================================================================

client.on("message", async (msg) => {
  try {
    const from = msg.from;
    const txt = msg.body?.trim() || "";
    const isFromMe = msg.fromMe || false;

    // ========================================================================
    // FILTROS INICIAIS
    // ========================================================================

    // 1. IGNORAR GRUPOS
    if (from.endsWith("@g.us")) {
      logger.info(`Ignorando mensagem de grupo: ${from}`);
      return;
    }

    // 2. IGNORAR STATUS
    if (from === "status@broadcast") {
      logger.info("Ignorando mensagem de status@broadcast");
      return;
    }

    // 3. IGNORAR MENSAGENS ANTIGAS (> 15 segundos)
    const agora = Math.floor(Date.now() / 1000);
    const delay = agora - msg.timestamp;
    
    if (delay > 15) {
      logger.info(`Ignorando mensagem antiga de ${from}. Delay: ${delay}s`);
      return;
    }

    logger.info(`[${isFromMe ? "ATENDENTE" : "CLIENTE"}] Mensagem de ${from}: ${txt}`);

    // ========================================================================
    // COMANDO /FECHAR (ATENDENTE)
    // ========================================================================
    // Permite que o atendente feche chamados a qualquer momento
    // Formato: /fechar ou /fechar 5511999999999
    
    if (txt.toLowerCase().startsWith("/fechar")) {
      const parts = txt.split(/\s+/).filter(Boolean);
      
      // Se passou um número específico como parâmetro
      if (parts.length > 1) {
        const numeroAlvo = normalizarNumero(parts[1]);
        
        if (atendimentos[numeroAlvo]) {
          logger.info(`Atendente fechando chamado de ${numeroAlvo} via comando /fechar`);
          
          try {
            await client.sendMessage(numeroAlvo, mensagemFeedback);
            logger.info(`Feedback enviado para ${numeroAlvo}`);
          } catch (err) {
            logger.warn(`Não foi possível enviar feedback para ${numeroAlvo}: ${err.message}`);
          }
          
          fecharChamado(numeroAlvo);
          
          try {
            await msg.reply(`✅ Atendimento de ${numeroAlvo} encerrado com sucesso.`);
          } catch (err) {
            logger.warn(`Erro ao enviar confirmação: ${err.message}`);
          }
        } else {
          try {
            await msg.reply(`⚠️ Não há atendimento aberto para ${numeroAlvo}.`);
          } catch (err) {
            logger.warn(`Erro ao enviar resposta: ${err.message}`);
          }
        }
        return;
      }
      
      // Se não passou número, fecha o chamado da conversa atual
      if (atendimentos[from]) {
        logger.info(`Fechando chamado de ${from} via comando /fechar`);
        
        try {
          await msg.reply(mensagemFeedback);
          logger.info(`Feedback enviado para ${from}`);
        } catch (err) {
          logger.warn(`Erro ao enviar feedback para ${from}: ${err.message}`);
        }
        
        fecharChamado(from);
        return;
      } else {
        try {
          await msg.reply("⚠️ Não há atendimento aberto nesta conversa.");
        } catch (err) {
          logger.warn(`Erro ao enviar resposta: ${err.message}`);
        }
        return;
      }
    }

    // ========================================================================
    // COMANDO /BOT (REATIVAR BOT)
    // ========================================================================
    
    if (txt.toLowerCase() === "/bot") {
      logger.info(`Reativando bot para ${from} via comando /bot`);
      fecharChamado(from);
      
      try {
        await msg.reply("✅ Assistente virtual reativado. Digite *menu* para ver as opções.");
      } catch (err) {
        logger.warn(`Erro ao responder /bot: ${err.message}`);
      }
      return;
    }

    // ========================================================================
    // GARANTIR REGISTRO DE ATENDIMENTO E ATUALIZAR ÚLTIMO CONTATO
    // ========================================================================
    
    ensureAtendimento(from);
    atendimentos[from].ultimoContato = Date.now();
    saveAtendimentos();

    // ========================================================================
    // DETECÇÃO DE ENCERRAMENTO POR FRASE NATURAL (ATENDENTE)
    // ========================================================================
    // Se for mensagem do atendente (fromMe) e detectar frase de encerramento,
    // fecha o chamado e envia feedback ao cliente
    
    if (isFromMe && atendimentos[from]?.state === "chamado_aberto") {
      if (detectEncerramentoAtendente(txt)) {
        logger.info(`Atendente enviou frase de encerramento para ${from}. Fechando chamado.`);
        
        try {
          await client.sendMessage(from, mensagemFeedback);
          logger.info(`Feedback automático enviado para ${from}`);
        } catch (err) {
          logger.warn(`Erro ao enviar feedback para ${from}: ${err.message}`);
        }
        
        fecharChamado(from);
        return;
      }
    }

    // ========================================================================
    // SILENCIAR BOT EM ATENDIMENTO HUMANO
    // ========================================================================
    // Se o estado for "chamado_aberto", o bot fica silenciado para mensagens do cliente
    // Apenas permite que o cliente feche com palavras-chave específicas
    
    if (atendimentos[from]?.state === "chamado_aberto") {
      // Se for mensagem do atendente, não fazer nada (deixa fluir)
      if (isFromMe) {
        logger.info(`Mensagem do atendente em ${from}. Bot permanece silenciado.`);
        return;
      }
      
      // Se cliente enviar palavras de encerramento
      if (/^(fechar|encerrar|sair)$/i.test(txt) || txt === "6") {
        logger.info(`Cliente ${from} solicitou encerramento durante atendimento humano.`);
        
        try {
          await msg.reply(mensagemFeedback);
          logger.info(`Feedback enviado para ${from}`);
        } catch (err) {
          logger.warn(`Erro ao enviar feedback para ${from}: ${err.message}`);
        }
        
        fecharChamado(from);
        return;
      }

      // Cliente enviou mensagem mas está em atendimento humano: bot fica silenciado
      logger.info(`Bot silenciado para ${from} — cliente em atendimento humano.`);
      return;
    }
    
    if (/^(menu|inicio|voltar|cancelar|0)$/i.test(txt)) {
      logger.info(`Cliente ${from} solicitou menu/reset`);
      fecharChamado(from);
      
      try {
        await msg.reply(menuText());
      } catch (err) {
        logger.warn(`Erro ao enviar menu: ${err.message}`);
      }
      return;
    }
    
    const intent = detectIntent(txt);

    if (intent === "menu") {
      try {
        await msg.reply(menuText());
      } catch (err) {
        logger.warn(`Erro ao enviar menu: ${err.message}`);
      }
      return;
    }

    if (intent === "portal") {
      try {
        await msg.reply("🌐 Portais LM:\nLM Moto: https://portal.lmmoto.com.br/\nLM Bike: https://portal.lmbike.com.br/");
      } catch (err) {
        logger.warn(`Erro ao enviar portais: ${err.message}`);
      }
      return;
    }

    if (intent === "sac") {
      logger.info(`Cliente ${from} solicitou SAC/Garantia`);
      abrirChamado(from);

      try {
        fs.appendFileSync(
          path.join(LOGS_DIR, "chamados-sac.log"),
          JSON.stringify({ telefone: from, motivo: "sac", at: new Date().toISOString() }) + "\n"
        );
      } catch (err) {
        logger.warn(`Erro ao registrar log SAC: ${err.message}`);
      }

      try {
        await msg.reply(
          "A respeito de garantia, entre em contato diretamente com o SAC.\n\n" +
          "Número de atendimento: 31 3328 8600 (Opção 3)\n" +
          "Link WhatsApp: https://api.whatsapp.com/send?phone=558007094103&text=Oi%20preciso%20de%20ajuda%20\n" +
          "E-mail: posvenda@lm2rodas.com.br\n" +
          "Atendimento LM Bike\n" +
          "Business Account"
        );
      } catch (err) {
        logger.warn(`Erro ao enviar resposta SAC: ${err.message}`);
      }
      return;
    }

    if (intent === "suporte") {
      logger.info(`Cliente ${from} solicitou suporte humano`);
      abrirChamado(from);

      try {
        fs.appendFileSync(
          path.join(LOGS_DIR, "chamados.log"),
          JSON.stringify({ telefone: from, motivo: "suporte", at: new Date().toISOString() }) + "\n"
        );
      } catch (err) {
        logger.warn(`Erro ao registrar log suporte: ${err.message}`);
      }

      try {
        await msg.reply("⏳ Aguarde! Estamos direcionando você ao suporte humano.");
      } catch (err) {
        logger.warn(`Erro ao enviar resposta suporte: ${err.message}`);
      }
      return;
    }
    
    if (intent === "carrinho") {
      logger.info(`Cliente ${from} iniciou fluxo carrinho sumiu`);
      setState(from, "aguardando_cnpj_carrinho");
      
      try {
        await msg.reply("🛒 Envie o *CNPJ* para verificarmos seu carrinho.");
      } catch (err) {
        logger.warn(`Erro ao responder carrinho: ${err.message}`);
      }
      return;
    }

    if (getState(from) === "aguardando_cnpj_carrinho") {
      const cnpj = txt.replace(/\D/g, "");
      
      if (!validarCNPJ(cnpj)) {
        try {
          await msg.reply("❌ CNPJ inválido. Envie 14 números.");
        } catch (err) {
          logger.warn(`Erro ao responder CNPJ inválido: ${err.message}`);
        }
        return;
      }

      updateData(from, { cnpj });

      try {
        fs.appendFileSync(
          path.join(LOGS_DIR, "chamados-carrinho.log"),
          JSON.stringify({ telefone: from, cnpj, at: new Date().toISOString() }) + "\n"
        );
      } catch (err) {
        logger.warn(`Erro ao registrar log carrinho: ${err.message}`);
      }

      abrirChamado(from);
      
      try {
        await msg.reply("⏳ Aguarde! Estamos direcionando seu chamado ao suporte.");
      } catch (err) {
        logger.warn(`Erro ao responder carrinho: ${err.message}`);
      }
      return;
    }
    
    if (intent === "cadastro") {
      logger.info(`Cliente ${from} iniciou fluxo cadastro`);
      setState(from, "aguardando_cnpj");
      
      try {
        await msg.reply("📄 Vamos iniciar seu cadastro! Envie o *CNPJ* (somente números).");
      } catch (err) {
        logger.warn(`Erro ao responder cadastro: ${err.message}`);
      }
      return;
    }

    if (getState(from) === "aguardando_cnpj") {
      const cnpj = txt.replace(/\D/g, "");

      if (!validarCNPJ(cnpj)) {
        try {
          await msg.reply("❌ CNPJ inválido. Envie *14 números*.");
        } catch (err) {
          logger.warn(`Erro ao responder CNPJ inválido: ${err.message}`);
        }
        return;
      }

      updateData(from, { cnpj });
      setState(from, "aguardando_segmento");

      try {
        await msg.reply("Escolha o segmento:\n1️⃣ Moto\n2️⃣ Bike");
      } catch (err) {
        logger.warn(`Erro ao responder segmento: ${err.message}`);
      }
      return;
    }

    if (getState(from) === "aguardando_segmento") {
      if (txt === "1") {
        updateData(from, { segmento: "Moto" });
      } else if (txt === "2") {
        updateData(from, { segmento: "Bike" });
      } else {
        try {
          await msg.reply("❌ Escolha *1* para Moto ou *2* para Bike.");
        } catch (err) {
          logger.warn(`Erro ao responder segmento inválido: ${err.message}`);
        }
        return;
      }

      setState(from, "aguardando_cidade");
      
      try {
        await msg.reply("Informe sua cidade e estado (ex: Lagoa da Prata - MG).");
      } catch (err) {
        logger.warn(`Erro ao responder cidade: ${err.message}`);
      }
      return;
    }

    if (getState(from) === "aguardando_cidade") {
      if (txt.length < 3) {
        try {
          await msg.reply("❌ Informe sua cidade corretamente.");
        } catch (err) {
          logger.warn(`Erro ao responder cidade inválida: ${err.message}`);
        }
        return;
      }

      updateData(from, { cidade: txt });

      const info = getData(from);

      try {
        fs.appendFileSync(
          path.join(LOGS_DIR, "cadastros.log"),
          JSON.stringify({ telefone: from, ...info, at: new Date().toISOString() }) + "\n"
        );
      } catch (err) {
        logger.warn(`Erro ao registrar log cadastro: ${err.message}`);
      }

      abrirChamado(from);

      try {
        await msg.reply("⏳ *Cadastro enviado com sucesso!*\nEstamos direcionando você para um vendedor agora mesmo! 😊");
      } catch (err) {
        logger.warn(`Erro ao responder cadastro: ${err.message}`);
      }
      return;
    }
    
    if (["1", "2", "3", "4", "5", "6"].includes(txt)) {
      switch (txt) {
        case "1":
          logger.info(`Cliente ${from} selecionou opção 1 (Cadastro)`);
          setState(from, "aguardando_cnpj");
          try {
            await msg.reply("📄 Envie o *CNPJ* (somente números).");
          } catch (err) {
            logger.warn(`Erro ao responder opção 1: ${err.message}`);
          }
          return;

        case "2":
          logger.info(`Cliente ${from} selecionou opção 2 (Carrinho sumiu)`);
          setState(from, "aguardando_cnpj_carrinho");
          try {
            await msg.reply("🛒 Envie o *CNPJ* para verificarmos seu carrinho.");
          } catch (err) {
            logger.warn(`Erro ao responder opção 2: ${err.message}`);
          }
          return;

        case "3":
          logger.info(`Cliente ${from} selecionou opção 3 (SAC)`);
          abrirChamado(from);
          
          try {
            fs.appendFileSync(
              path.join(LOGS_DIR, "chamados-sac.log"),
              JSON.stringify({ telefone: from, motivo: "sac", at: new Date().toISOString() }) + "\n"
            );
          } catch (err) {
            logger.warn(`Erro ao registrar log SAC: ${err.message}`);
          }
          
          try {
            await msg.reply(
              "A respeito de garantia, entre em contato diretamente com o SAC.\n\n" +
              "Número de atendimento: 31 3328 8600 (Opção 3)\n" +
              "Link WhatsApp: https://api.whatsapp.com/send?phone=558007094103&text=Oi%20preciso%20de%20ajuda%20\n" +
              "E-mail: posvenda@lm2rodas.com.br\n" +
              "Atendimento LM Bike\n" +
              "Business Account"
            );
          } catch (err) {
            logger.warn(`Erro ao responder opção 3: ${err.message}`);
          }
        return;

    case "4":
      logger.info(`Cliente ${from} selecionou opção 4 (Portal)`);
      try {
        await msg.reply("🌐 Portais LM:\nLM Moto: https://portal.lmmoto.com.br/\nLM Bike: https://portal.lmbike.com.br/");
      } catch (err) {
        logger.warn(`Erro ao responder opção 4: ${err.message}`);
      }
      return;

    case "5":
      logger.info(`Cliente ${from} selecionou opção 5 (Suporte humano)`);
      abrirChamado(from);
      
      try {
        fs.appendFileSync(
          path.join(LOGS_DIR, "chamados.log"),
          JSON.stringify({ telefone: from, motivo: "suporte", at: new Date().toISOString() }) + "\n"
        );
      } catch (err) {
        logger.warn(`Erro ao registrar log suporte: ${err.message}`);
      }
      
      try {
        await msg.reply("⏳ Aguarde! Encaminhando para suporte humano...");
      } catch (err) {
        logger.warn(`Erro ao responder opção 5: ${err.message}`);
      }
      return;

    case "6":
      logger.info(`Cliente ${from} selecionou opção 6 (Encerrar)`);
      try {
        await msg.reply(mensagemFeedback);
      } catch (err) {
        logger.warn(`Erro ao enviar feedback: ${err.message}`);
      }
      fecharChamado(from);
      return;
  }
}

logger.info(`Mensagem não reconhecida de ${from}. Enviando menu.`);
try {
  await msg.reply(menuText());
} catch (err) {
  logger.warn(`Erro ao enviar fallback menu: ${err.message}`);
}

} catch (err) {
logger.error('Erro crítico no handler de mensagem: ${err.message}');
logger.error(err.stack);
}
});

client.initialize();

const app = express();
app.get("/", (_, res) => res.send("LM Bot — Versão Final OK"));
app.listen(3000, () => logger.info("Servidor HTTP rodando na porta 3000"));