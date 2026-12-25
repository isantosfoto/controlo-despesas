/* Controlo de Despesas — app standalone, JSON como fonte de verdade.
   Abre sempre limpa: sem dados embutidos e sem estado local como
   fonte. O ecrã inicial pede o ficheiro JSON atual e só depois de
   carregado mostra os dados. Exceção: no Chrome/Edge, se houver
   handle de guardado automático com permissão, retoma esse mesmo
   JSON sem pedir outra vez. Export/guardado automático escrevem
   no JSON. Sem servidor, sem contas. */
(function(){
'use strict';
var core = window.CDCore, MESES = core.MESES;
/* Chave da versão anterior (dados no browser). Já NÃO é fonte:
   só é lida, a pedido explícito no ecrã de abertura, para resgatar
   dados antigos e passá-los para o JSON. Nunca é escrita. */
var CHAVE_LEGADO = 'controlo-despesas-v1';
var CORES = ['#171713','#FF7A45','#FFC94D','#C6E265','#BFE8D2','#D8C7A8','#A39B8C','#FFB84D','#2E7D5B'];

var estado = null; /* null até o JSON ser carregado no ecrã de abertura */
var vista = 'inicio';
var ficheiroFonte = null; /* nome do JSON carregado */
var alteracoesPorGuardar = false; /* edições ainda não escritas no JSON */
var mesSel = mesAtual();
/* Estado expandir/colapsar de cada secção: perpétuo durante a
   sessão e persistido em localStorage (chave própria, fora dos
   dados financeiros), para sobreviver a edições, navegação entre
   vistas, re-render e recarregar a página. Chave folha:bloco —
   há ids repetidos entre Pessoal e Casa (ex.: total_despesas). */
var CHAVE_BLOCOS = 'controlo-despesas-blocos-v1';
var blocosAbertos = carregarBlocosAbertos();
function chaveBloco(folha, blocoId){ return folha + ':' + blocoId; }
function carregarBlocosAbertos(){
  var padrao = { 'pessoal:rendimentos':true, 'casa:entradas':true,
                 'casa:despesas_casa':true, 'pessoal:compras_outros':false };
  try {
    var guardado = JSON.parse(localStorage.getItem(CHAVE_BLOCOS) || 'null');
    if (guardado && typeof guardado === 'object')
      Object.keys(guardado).forEach(function(k){ padrao[k] = !!guardado[k]; });
  } catch(err){ /* localStorage indisponível: fica o padrão em memória */ }
  return padrao;
}
function definirBlocoAberto(folha, blocoId, aberto){
  blocosAbertos[chaveBloco(folha, blocoId)] = !!aberto;
  try { localStorage.setItem(CHAVE_BLOCOS, JSON.stringify(blocosAbertos)); }
  catch(err){ /* sem persistência, o estado mantém-se na sessão */ }
}
var destaque = null; /* {folha, bloco, linha} vindo da pesquisa */
var chavePosicaoAnterior = null; /* vista|mês|ano: posicionar tabelas só quando muda */
/* Guardado automático (File System Access): handle guardado em
   IndexedDB; estado: desligado|ativo|permissao|conflito|erro|nao-suportado */
var auto = { handle:null, estado:'desligado', nome:null, ultimaGravacao:null,
             ultimoConteudo:null, timer:null, fila:Promise.resolve(),
             pendente:false, avisoErro:false };

function mesAtual(){
  var hoje = new Date();
  return (estado && estado.anoAtivo === hoje.getFullYear()) ? hoje.getMonth() : 11;
}
/* Abertura: 'a-verificar' (Chrome a tentar retomar o handle),
   'aguardar' (à espera do ficheiro), 'erro' (ficheiro inválido). */
var abertura = { fase:'aguardar', erro:null };
function registarAtualizacao(d){
  d = d || dados();
  d.meta = d.meta || {};
  d.meta.ultima_atualizacao = new Date().toISOString();
}
function textoUltimaAtualizacao(){
  if (!estado) return 'Última atualização: —';
  var d = dados();
  var iso = d.meta && d.meta.ultima_atualizacao;
  function dois(n){ return (n < 10 ? '0' : '') + n; }
  if (iso){
    var dt = new Date(iso);
    if (!isNaN(dt.getTime()))
      return 'Última atualização: ' + dois(dt.getDate()) + '/' + dois(dt.getMonth() + 1) + '/' +
        dt.getFullYear() + ' ' + dois(dt.getHours()) + ':' + dois(dt.getMinutes());
  }
  var legado = d.definicoes && d.definicoes.atualizado_a;
  if (legado && /^\d{4}-\d{2}-\d{2}/.test(legado))
    return 'Última atualização: ' + legado.slice(8,10) + '/' + legado.slice(5,7) + '/' + legado.slice(0,4);
  return 'Última atualização: —';
}
function mostrarUltimaAtualizacao(){
  var el = document.getElementById('ultima-atualizacao');
  if (el) el.textContent = textoUltimaAtualizacao();
}
/* Estado da última cópia de segurança: só metadados (data + nome do
   ficheiro) em localStorage, nunca dados financeiros. Atualiza em
   cada exportação JSON datada e em cada gravação automática. */
var CHAVE_BACKUP = 'controlo-despesas-ultimo-backup-v1';
function registarBackup(nome){
  try { localStorage.setItem(CHAVE_BACKUP,
    JSON.stringify({ em:Date.now(), nome:nome || null })); } catch(err){}
  mostrarEstadoBackup();
}
function infoBackup(){
  try { return JSON.parse(localStorage.getItem(CHAVE_BACKUP) || 'null'); }
  catch(err){ return null; }
}
function textoEstadoBackup(){
  var b = infoBackup();
  if (!b || !b.em) return 'Última cópia de segurança: ainda nenhuma neste aparelho — exporta em ⚙';
  return 'Última cópia de segurança: ' + formatarDataHora(b.em) +
    (b.nome ? ' · ' + b.nome : '');
}
function mostrarEstadoBackup(){
  var el = document.getElementById('estado-backup');
  if (el) el.textContent = textoEstadoBackup();
  var det = document.getElementById('backup-detalhe');
  if (det) det.textContent = textoEstadoBackup();
}
function nomeExportDatado(prefixo){
  var d = new Date();
  function dois(n){ return (n < 10 ? '0' : '') + n; }
  return prefixo + '-' + d.getFullYear() + dois(d.getMonth() + 1) + dois(d.getDate()) +
    '-' + dois(d.getHours()) + dois(d.getMinutes()) + '.json';
}
/* Aviso de importação antiga: true = pode avançar. Compara o
   timestamp dos dados a importar com o dos dados atuais; se for
   mais antigo (ou sem data e já houver dados), pede confirmação
   explícita. Cancelar não altera nada. */
function confirmarImportacao(tsImportado, origem){
  var tsAtual = timestampLocal();
  if (!estado || !tsAtual) return true;
  if (tsImportado && tsImportado >= tsAtual - 1000) return true;
  var msg = tsImportado
    ? '⚠️ Estes dados são MAIS ANTIGOS do que os que estão na app.\n\n' +
      'Ficheiro (' + origem + '): ' + formatarDataHora(tsImportado) + '\n' +
      'Dados atuais na app: ' + formatarDataHora(tsAtual) + '\n\n' +
      'Importar substitui os dados atuais e podes perder alterações recentes.\n' +
      'OK = importar mesmo assim. Cancelar = manter os dados atuais (nada muda).'
    : '⚠️ Este ficheiro não tem data de atualização, por isso não dá para ' +
      'confirmar se é mais recente do que os dados atuais (' +
      formatarDataHora(tsAtual) + ').\n\n' +
      'OK = importar mesmo assim. Cancelar = manter os dados atuais (nada muda).';
  return confirm(msg);
}
function guardar(marcarAtualizacao){
  /* O JSON é a fonte: nada de gravar o estado no browser.
     Edições ficam em memória e escrevem-se no JSON pelo guardado
     automático (Chrome/Edge) ou pelo export manual (⚙). */
  if (marcarAtualizacao){ registarAtualizacao(); alteracoesPorGuardar = true; }
  mostrarUltimaAtualizacao();
  mostrarEstadoAuto();
  agendarAutoExport();
}
function dados(){ return estado.anos[estado.anoAtivo]; }
function calc(){ return core.calcAno(dados()); }
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
  return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
function eur(v){ return core.eur(v); }
function pct(v){ return v == null ? '–' : Math.round(v * 100) + '%'; }
/* Coloração semântica de balanços (Painéis e equivalentes):
   negativo -> terracota; positivo forte -> verde; positivo fraco
   ou zero -> neutro, sem destaque. Forte = pelo menos 20% da
   referência do período (rendimentos no Pessoal, entradas na
   Casa) e pelo menos 50 €, para um mês pequeno não pintar de
   verde por uma diferença residual. */
function classeBalanco(valor, referencia){
  if (valor == null || isNaN(valor)) return '';
  if (valor < -0.005) return 'bal-negativo';
  if (referencia > 0 && valor >= 50 && valor / referencia >= 0.20)
    return 'bal-forte';
  return '';
}
/* Saldos acumulados: só o negativo merece alerta; positivo é o
   estado normal e fica neutro (não pintar tudo de verde). */
function classeSaldo(valor){
  return (valor != null && valor < -0.005) ? 'bal-negativo' : '';
}
var toastTimer = null;
function toast(msg){
  var t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ t.hidden = true; }, 3400);
}

/* ================= Guardado automático (File System Access) =================
   Chrome/Edge: o Ivan escolhe uma vez o ficheiro JSON (ex.: na pasta
   do Drive) e cada gravação escreve lá automaticamente. Firefox/Zen
   e Safari não expõem showSaveFilePicker: fica o export manual. */
function autoSuportado(){
  return typeof window.showSaveFilePicker === 'function';
}

function formatarDataHora(ms){
  if (!ms) return '—';
  var dt = new Date(ms);
  function dois(n){ return (n < 10 ? '0' : '') + n; }
  return dois(dt.getDate()) + '/' + dois(dt.getMonth() + 1) + '/' + dt.getFullYear() +
    ' ' + dois(dt.getHours()) + ':' + dois(dt.getMinutes());
}
function timestampDeAnos(anos){
  var max = 0;
  Object.keys(anos || {}).forEach(function(a){
    var d = anos[a], iso = d && d.meta && d.meta.ultima_atualizacao;
    var t = iso ? Date.parse(iso) : NaN;
    if (!isNaN(t) && t > max) max = t;
    var legado = d && d.definicoes && d.definicoes.atualizado_a;
    if (!iso && legado){
      var tl = Date.parse(legado);
      if (!isNaN(tl) && tl > max) max = tl;
    }
  });
  return max;
}
function timestampLocal(){ return estado ? timestampDeAnos(estado.anos) : 0; }
function timestampPayload(json, fallbackMs){
  var t = json ? timestampDeAnos(json.anos) : 0;
  if (!t && json && json._auto && json._auto.gravado_em) t = Date.parse(json._auto.gravado_em) || 0;
  return t || fallbackMs || 0;
}
/* ================= Carregar o JSON (fonte de verdade) =================
   Aceita os dois formatos que a app exporta: backup completo
   ({anoAtivo, anos:{...}}, o ficheiro do guardado automático) e
   JSON de um ano ({definicoes, pessoal, casa, ...}). */
function validarDadosAno(d){
  return !!(d && d.definicoes && d.definicoes.ano && d.pessoal && d.casa &&
            Array.isArray(d.pessoal.blocos) && Array.isArray(d.casa.blocos));
}
function normalizarPayload(json){
  if (!json || typeof json !== 'object')
    throw new Error('O ficheiro não contém um JSON desta app.');
  if (json.anos && json.anoAtivo){
    if (!validarDadosAno(json.anos[json.anoAtivo]))
      throw new Error('O backup não tem dados válidos do ano ativo (' + json.anoAtivo + ').');
    return json;
  }
  if (validarDadosAno(json)){
    var anos = {}; anos[json.definicoes.ano] = json;
    return { anoAtivo: json.definicoes.ano, anos: anos };
  }
  throw new Error('Ficheiro sem a estrutura esperada. Escolhe o JSON ' +
                  'exportado pela app (ex.: controlo-despesas.json na pasta do Drive).');
}
function carregarEstado(novoEstado, nomeFicheiro, porGuardar){
  estado = novoEstado;
  ficheiroFonte = nomeFicheiro || null;
  alteracoesPorGuardar = !!porGuardar;
  abertura.fase = 'aguardar'; abertura.erro = null;
  vista = 'inicio'; mesSel = mesAtual();
  render();
}
function erroAbertura(mensagem){
  abertura.fase = 'erro'; abertura.erro = mensagem;
  if (!estado) render(); else toast(mensagem);
}
/* Resgate opcional dos dados da versão anterior neste browser.
   Não é fonte nem aparece como dados: é um botão secundário no
   ecrã de abertura, só se existir cópia antiga, para o Ivan a
   passar para o JSON (export/guardado automático) sem a perder. */
function infoLegado(){
  try {
    var bruto = localStorage.getItem(CHAVE_LEGADO);
    if (!bruto) return null;
    var e = JSON.parse(bruto);
    if (!e || !e.anos || !validarDadosAno(e.anos[e.anoAtivo])) return null;
    return { estado:e, ts:timestampDeAnos(e.anos) };
  } catch(err){ return null; }
}
function recuperarLegado(){
  var info = infoLegado();
  if (!info){ erroAbertura('Não há dados antigos neste browser para recuperar.'); return; }
  carregarEstado(info.estado, null, true);
  toast('Dados antigos recuperados deste browser. Exporta o JSON em ⚙ ' +
        '(ou ativa o guardado automático) para passarem a viver no ficheiro.');
}
/* Botão principal do ecrã de abertura. No Chrome/Edge usa
   showOpenFilePicker: o handle obtido serve logo para o guardado
   automático no mesmo ficheiro. Sem essa API (Firefox/Zen/Safari)
   ou se ela for recusada (ex.: ficheiro local), cai para o
   seletor de ficheiro habitual — carrega, e o export é manual. */
async function abrirFicheiroJson(){
  if (typeof window.showOpenFilePicker === 'function'){
    var handles;
    try {
      handles = await window.showOpenFilePicker({
        types: [{ description:'Dados do Controlo de Despesas (JSON)',
                  accept:{ 'application/json':['.json'] } }]
      });
    } catch(err){
      if (err && err.name === 'AbortError') return; /* cancelou: fica no ecrã de abertura */
      document.getElementById('ficheiro-json').click();
      return;
    }
    var handle = handles && handles[0];
    if (!handle) return;
    try {
      var ficheiro = await handle.getFile();
      var texto = await ficheiro.text();
      var novoEstado = normalizarPayload(JSON.parse(texto));
      carregarEstado(novoEstado, handle.name, false);
      /* Tentar ficar a guardar automaticamente neste mesmo ficheiro. */
      var permissao = null;
      try { permissao = await handle.requestPermission({ mode:'readwrite' }); }
      catch(err){ permissao = null; }
      if (permissao === 'granted'){
        auto.handle = handle; auto.nome = handle.name;
        auto.ultimoConteudo = texto; auto.estado = 'ativo'; auto.avisoErro = false;
        try { await idbOperacao('readwrite', function(s){ return s.put(handle, 'autoExport'); }); }
        catch(err){ /* handle fica só nesta sessão */ }
        mostrarEstadoAuto();
        toast('Dados carregados de ' + handle.name + '. Guardado automático ativo neste ficheiro.');
      } else {
        mostrarEstadoAuto();
        toast('Dados carregados de ' + handle.name + '. Sem permissão de escrita: ' +
              'ativa o guardado automático em ⚙ ou exporta no fim da sessão.');
      }
    } catch(err){
      erroAbertura('Não foi possível carregar ' + handle.name + ': ' + err.message);
    }
    return;
  }
  document.getElementById('ficheiro-json').click();
}
/* Chrome/Edge ao abrir: retomar o JSON do guardado automático.
   O ficheiro manda — carrega-se o que lá está, nunca se escreve
   por cima na abertura. */
async function carregarDoHandleAuto(){
  var atual = await lerFicheiroAuto();
  if (!atual.texto.trim())
    throw new Error('O ficheiro ' + (auto.nome || '') + ' está vazio.');
  var novoEstado = normalizarPayload(atual.json);
  auto.ultimoConteudo = atual.texto;
  auto.estado = 'ativo'; auto.avisoErro = false;
  carregarEstado(novoEstado, auto.nome, false);
}

function payloadAuto(){
  var copia = JSON.parse(JSON.stringify(estado));
  copia._auto = { app:'controlo-despesas', gravado_em:new Date().toISOString() };
  return JSON.stringify(copia, null, 2);
}
/* IndexedDB mínimo para guardar o handle entre aberturas */
function idbAbrir(){
  return new Promise(function(resolve, reject){
    var pedido = indexedDB.open('controlo-despesas-fs', 1);
    pedido.onupgradeneeded = function(){ pedido.result.createObjectStore('handles'); };
    pedido.onsuccess = function(){ resolve(pedido.result); };
    pedido.onerror = function(){ reject(pedido.error); };
  });
}
function idbOperacao(modo, fn){
  return idbAbrir().then(function(db){
    return new Promise(function(resolve, reject){
      var tx = db.transaction('handles', modo);
      var pedido = fn(tx.objectStore('handles'));
      pedido.onsuccess = function(){ resolve(pedido.result); };
      pedido.onerror = function(){ reject(pedido.error); };
      tx.oncomplete = function(){ db.close(); };
    });
  });
}
function mostrarEstadoAuto(){
  var el = document.getElementById('estado-autoexport');
  var texto, classe = '';
  if (!estado){
    texto = abertura.fase === 'a-verificar'
      ? 'A verificar o ficheiro guardado…'
      : 'À espera do ficheiro JSON para começar';
  } else if (!autoSuportado()){
    texto = (ficheiroFonte ? 'Ficheiro: ' + ficheiroFonte + ' · ' : '') +
      (alteracoesPorGuardar
        ? 'alterações por guardar — exporta o JSON em ⚙'
        : 'sem guardado automático neste browser — export manual em ⚙');
    if (alteracoesPorGuardar) classe = 'aviso';
  } else if (auto.estado === 'ativo'){
    texto = 'A guardar automaticamente em ' + (auto.nome || 'ficheiro JSON') +
      (auto.ultimaGravacao ? ' · última gravação ' + formatarDataHora(auto.ultimaGravacao).slice(11) : '');
    classe = 'ok';
  } else if (auto.estado === 'permissao'){
    texto = 'Guardado automático em pausa — clica para retomar (' + (auto.nome || 'ficheiro') + ')';
    classe = 'aviso';
  } else if (auto.estado === 'conflito'){
    texto = 'Guardado automático em pausa: o ficheiro tem dados mais recentes — resolve em ⚙';
    classe = 'aviso';
  } else if (auto.estado === 'erro'){
    texto = 'Guardado automático com erro — verifica em ⚙ (export manual continua disponível)';
    classe = 'aviso';
  } else {
    texto = (ficheiroFonte ? 'Ficheiro: ' + ficheiroFonte + ' · ' : '') +
      'guardado automático desligado — ativa em ⚙ Definições' +
      (alteracoesPorGuardar ? ' · alterações por guardar' : '');
    if (alteracoesPorGuardar) classe = 'aviso';
  }
  if (el){ el.textContent = texto; el.className = 'estado-autoexport ' + classe; el.title = texto; }
  var detalhe = document.getElementById('autoexport-detalhe');
  if (detalhe) detalhe.textContent = texto + (auto.estado === 'ativo' && auto.ultimaGravacao
    ? ' (' + formatarDataHora(auto.ultimaGravacao) + ')' : '');
  mostrarEstadoBackup();
}
function agendarAutoExport(){
  if (!auto.handle || auto.estado !== 'ativo') return;
  auto.pendente = true;
  clearTimeout(auto.timer);
  auto.timer = setTimeout(function(){
    auto.fila = auto.fila.then(function(){ return escreverAuto(false); });
  }, 800);
}
async function lerFicheiroAuto(){
  var ficheiro = await auto.handle.getFile();
  var texto = await ficheiro.text();
  var json = null;
  if (texto.trim()){ try { json = JSON.parse(texto); } catch(e){ json = null; } }
  return { texto:texto, json:json, ts:timestampPayload(json, ficheiro.lastModified),
           modificado:ficheiro.lastModified };
}
async function escreverAuto(forcar){
  if (!auto.handle) return false;
  auto.pendente = false;
  try {
    var permissao = await auto.handle.queryPermission({ mode:'readwrite' });
    if (permissao !== 'granted'){
      auto.estado = 'permissao'; mostrarEstadoAuto(); return false;
    }
    if (!forcar){
      var atual = await lerFicheiroAuto();
      if (atual.texto.trim() && atual.texto !== auto.ultimoConteudo){
        var externo = auto.ultimoConteudo !== null;
        if (externo || !atual.json || atual.ts > timestampLocal() + 1000){
          auto.estado = 'conflito'; mostrarEstadoAuto();
          toast('O ficheiro de guardado automático mudou fora da app (outro PC?). ' +
                'Não sobrescrevi — resolve em Definições ⚙.');
          return false;
        }
      }
    }
    var conteudo = payloadAuto();
    var writable = await auto.handle.createWritable();
    await writable.write(conteudo);
    await writable.close();
    auto.ultimoConteudo = conteudo;
    auto.ultimaGravacao = Date.now();
    registarBackup(auto.nome);
    alteracoesPorGuardar = false;
    auto.estado = 'ativo'; auto.avisoErro = false;
    mostrarEstadoAuto();
    return true;
  } catch(err){
    if (err && err.name === 'NotAllowedError'){
      auto.estado = 'permissao';
    } else {
      auto.estado = 'erro';
      if (!auto.avisoErro){
        auto.avisoErro = true;
        toast('Guardado automático falhou (' + (err && err.message || err) +
              '). Exporta manualmente em ⚙ para não perderes alterações.');
      }
    }
    mostrarEstadoAuto();
    return false;
  }
}
function importarPayloadAuto(json, texto){
  var novoEstado = normalizarPayload(json);
  auto.ultimoConteudo = texto;
  auto.estado = 'ativo';
  carregarEstado(novoEstado, auto.nome, false);
}
async function verificarFicheiroAoRetomar(){
  /* Retomar com dados já carregados: nunca sobrescrever um
     ficheiro mais recente do que os dados em memória. */
  try {
    var atual = await lerFicheiroAuto();
    if (atual.texto.trim() && (!atual.json || atual.ts > timestampLocal() + 1000)){
      auto.estado = 'conflito'; mostrarEstadoAuto();
      toast('O ficheiro ' + (auto.nome || '') + ' tem dados mais recentes (' +
            formatarDataHora(atual.ts) + ') do que os dados carregados (' +
            formatarDataHora(timestampLocal()) + '). Não sobrescrevi — resolve em Definições ⚙.');
      return;
    }
    auto.ultimoConteudo = atual.texto.trim() ? atual.texto : null;
    auto.estado = 'ativo';
    await escreverAuto(false);
  } catch(err){
    auto.estado = (err && err.name === 'NotAllowedError') ? 'permissao' : 'erro';
    mostrarEstadoAuto();
  }
}
async function ativarAutoExport(){
  if (!autoSuportado()){
    toast('Este browser não suporta guardado automático em ficheiro. Usa Chrome/Edge, ou exporta manualmente.');
    return;
  }
  var handle;
  try {
    handle = await window.showSaveFilePicker({
      suggestedName: 'controlo-despesas.json',
      types: [{ description:'Dados do Controlo de Despesas (JSON)',
                accept:{ 'application/json':['.json'] } }]
    });
  } catch(err){
    if (err && err.name !== 'AbortError') toast('Não foi possível escolher o ficheiro: ' + err.message);
    return;
  }
  auto.handle = handle; auto.nome = handle.name;
  try {
    var atual = await lerFicheiroAuto();
    if (atual.texto.trim() && !atual.json){
      if (!confirm('O ficheiro escolhido não parece um JSON desta app. Sobrescrever o seu conteúdo?')){
        auto.handle = null; auto.nome = null; auto.estado = 'desligado'; mostrarEstadoAuto(); return;
      }
    } else if (atual.json && atual.ts > timestampLocal() + 1000){
      var importar = confirm(
        'O ficheiro escolhido tem dados mais recentes (' + formatarDataHora(atual.ts) +
        ') do que este aparelho (' + formatarDataHora(timestampLocal()) + ').\n\n' +
        'OK = importar o ficheiro para a app.\n' +
        'Cancelar = manter os dados deste aparelho e sobrescrever o ficheiro.');
      try { await idbOperacao('readwrite', function(s){ return s.put(handle, 'autoExport'); }); }
      catch(e){ /* handle fica só nesta sessão */ }
      if (importar){
        importarPayloadAuto(atual.json, atual.texto);
        toast('A guardar automaticamente em ' + auto.nome + '.');
        return;
      }
      auto.estado = 'ativo'; auto.ultimoConteudo = atual.texto;
      await escreverAuto(true);
      render();
      toast('A guardar automaticamente em ' + auto.nome + '.');
      return;
    }
    try { await idbOperacao('readwrite', function(s){ return s.put(handle, 'autoExport'); }); }
    catch(e){ toast('O browser não deixou memorizar o ficheiro; o guardado automático fica só nesta sessão.'); }
    auto.estado = 'ativo';
    auto.ultimoConteudo = atual.texto.trim() ? atual.texto : null;
    await escreverAuto(false);
    render();
    toast('A guardar automaticamente em ' + auto.nome + '. Cada alteração escreve neste ficheiro.');
  } catch(err){
    auto.estado = 'erro'; mostrarEstadoAuto(); render();
    toast('Guardado automático falhou: ' + (err && err.message || err));
  }
}
async function retomarAutoExport(){
  if (!auto.handle){
    if (!estado){ abrirFicheiroJson(); return; }
    ativarAutoExport(); return;
  }
  try {
    var permissao = await auto.handle.requestPermission({ mode:'readwrite' });
    if (permissao !== 'granted'){
      toast('Permissão não concedida. ' + (estado
        ? 'O guardado automático continua em pausa.'
        : 'Escolhe o ficheiro JSON para começar.'));
      mostrarEstadoAuto(); if (!estado) render(); return;
    }
    if (!estado){
      /* Ecrã de abertura: o JSON guardado é a fonte, carrega-se. */
      await carregarDoHandleAuto();
      toast('Dados carregados de ' + auto.nome + '. Guardado automático ativo.');
      return;
    }
    await verificarFicheiroAoRetomar();
    if (auto.estado === 'ativo') toast('Guardado automático retomado em ' + auto.nome + '.');
    render();
  } catch(err){
    auto.estado = (err && err.name === 'NotAllowedError') ? 'permissao' : 'erro';
    if (!estado) erroAbertura('Não foi possível carregar ' + (auto.nome || 'o ficheiro guardado') +
                               ': ' + (err && err.message || err));
    else { mostrarEstadoAuto(); toast('Não foi possível retomar: ' + (err && err.message || err)); }
  }
}
async function restaurarAutoExport(){
  /* Abertura no Chrome/Edge: se houver handle com permissão,
     carrega esse JSON sem pedir outra vez. Sem handle ou sem
     permissão, fica o ecrã de abertura a pedir o ficheiro. */
  if (!autoSuportado()){
    auto.estado = 'nao-suportado'; abertura.fase = 'aguardar';
    mostrarEstadoAuto(); if (!estado) render(); return;
  }
  try {
    var handle = await idbOperacao('readonly', function(s){ return s.get('autoExport'); });
    if (!handle){
      auto.estado = 'desligado'; abertura.fase = 'aguardar';
      mostrarEstadoAuto(); if (!estado) render(); return;
    }
    auto.handle = handle; auto.nome = handle.name;
    var permissao = await handle.queryPermission({ mode:'readwrite' });
    if (permissao === 'granted'){
      await carregarDoHandleAuto();
    } else {
      auto.estado = 'permissao'; abertura.fase = 'aguardar';
      mostrarEstadoAuto(); if (!estado) render();
    }
  } catch(err){
    auto.estado = auto.handle ? 'erro' : 'desligado';
    if (!estado && auto.handle)
      erroAbertura('Não foi possível carregar ' + (auto.nome || 'o ficheiro guardado') +
                   ': ' + (err && err.message || err));
    else { abertura.fase = 'aguardar'; mostrarEstadoAuto(); if (!estado) render(); }
  }
}
async function desativarAutoExport(){
  clearTimeout(auto.timer);
  auto.handle = null; auto.nome = null; auto.ultimoConteudo = null;
  auto.estado = 'desligado'; auto.pendente = false;
  try { await idbOperacao('readwrite', function(s){ return s.delete('autoExport'); }); }
  catch(e){ /* já desligado nesta sessão */ }
  mostrarEstadoAuto(); render();
  toast('Guardado automático desligado. O ficheiro fica como está.');
}
async function resolverConflito(importar){
  if (!auto.handle) return;
  try {
    if (importar){
      var atual = await lerFicheiroAuto();
      if (!atual.json) throw new Error('O ficheiro não é um JSON válido desta app.');
      importarPayloadAuto(atual.json, atual.texto);
      toast('Dados do ficheiro importados. Guardado automático ativo em ' + auto.nome + '.');
    } else {
      if (!confirm('Sobrescrever ' + (auto.nome || 'o ficheiro') +
                   ' com os dados deste aparelho? Os dados mais recentes do ficheiro perdem-se.')) return;
      auto.estado = 'ativo';
      await escreverAuto(true);
      render();
      toast('Ficheiro sobrescrito. Guardado automático ativo em ' + auto.nome + '.');
    }
  } catch(err){
    toast('Não foi possível resolver: ' + (err && err.message || err));
  }
}

/* ================= Abertura (pedir o JSON) ================= */
function vistaAbertura(){
  var legado = infoLegado();
  var aVerificar = abertura.fase === 'a-verificar';
  var podeRetomar = autoSuportado() && auto.handle && auto.estado === 'permissao';
  return '<div class="abertura"><section class="cartao abertura-cartao surge" style="--i:0">' +
    '<img src="icons/favicon.svg" alt="" width="54" height="54" class="abertura-icone">' +
    '<p class="eyebrow">Controlo de Despesas</p>' +
    '<h2 class="abertura-titulo">Carregar os teus dados</h2>' +
    '<p class="suave">A app abre sempre limpa: os dados vivem no teu ficheiro ' +
    'JSON (ex.: <b>controlo-despesas.json</b> na pasta do Google Drive), ' +
    'que é a fonte de verdade. Escolhe-o para começar.</p>' +
    (aVerificar
      ? '<p class="pequeno suave mt">A verificar o ficheiro guardado…</p>'
      : '') +
    (abertura.fase === 'erro' && abertura.erro
      ? '<p class="abertura-erro" role="alert">' + esc(abertura.erro) + '</p>' : '') +
    '<div class="abertura-acoes">' +
    (podeRetomar
      ? '<button class="btn primario" id="btn-retomar-ficheiro">Continuar com ' +
        esc(auto.nome || 'o ficheiro guardado') + '</button>' : '') +
    '<button class="btn' + (podeRetomar ? '' : ' primario') + '" id="btn-abrir-json"' +
    (aVerificar ? ' disabled' : '') + '>Abrir ficheiro JSON…</button>' +
    '</div>' +
    (autoSuportado()
      ? '<p class="pequeno suave mt">No Chrome/Edge, o ficheiro que abrires fica ' +
        'ligado ao guardado automático: cada alteração escreve nele e, nas ' +
        'próximas aberturas com permissão, a app retoma-o sem pedir outra vez.</p>'
      : '<p class="pequeno suave mt">Neste browser não há guardado automático: ' +
        'no fim da sessão exporta o JSON em ⚙ Definições para a pasta do Drive.</p>') +
    (legado
      ? '<div class="abertura-legado"><p class="pequeno suave">Há dados da versão ' +
        'anterior guardados neste browser' +
        (legado.ts ? ' (última atualização ' + formatarDataHora(legado.ts) + ')' : '') +
        '. Não são carregados por omissão; recupera-os só se ainda não tiveres o JSON.</p>' +
        '<button class="btn pequeno-btn" id="btn-recuperar-legado">Recuperar dados antigos deste browser</button></div>'
      : '') +
    '</section></div>';
}

/* ================= Início ================= */
function vistaInicio(c){
  var d = dados(), def = d.definicoes, m = mesSel;
  var saldoP = c.pessoal.saldoMes[m], objetivo = def.objetivo_saldo_fim_ano_pessoal || 0;
  var pctObj = objetivo ? c.pessoal.saldoFimAno / objetivo : null;
  var porReceber = c.trabalhos.porReceberLista;
  var i = 0;
  function cartao(classe, conteudo){ return '<section class="cartao surge ' + classe + '" style="--i:' + (i++) + '">' + conteudo + '</section>'; }

  /* Gauge do objetivo integrado no cartão-carteira (sem cartão
     separado): arco à direita do saldo, legenda por baixo.
     A cor do arco e do valor reage à proximidade do objetivo,
     em gradiente suave (sem vermelho alarmista): longe terracota,
     a meio âmbar, perto lima escuro, atingido/acima verde. */
  function corObjetivo(p){
    var paragens = [[0,[198,90,46]],[0.5,[217,148,19]],[0.75,[150,160,32]],
                    [0.9,[111,163,46]],[1,[46,125,91]]];
    var t = Math.max(0, Math.min(1, p == null ? 0 : p));
    for (var k = 1; k < paragens.length; k++){
      if (t <= paragens[k][0]){
        var a = paragens[k-1], b = paragens[k];
        var f = (t - a[0]) / (b[0] - a[0]);
        var rgb = a[1].map(function(v, j){ return Math.round(v + (b[1][j] - v) * f); });
        return 'rgb(' + rgb.join(',') + ')';
      }
    }
    return 'rgb(46,125,91)';
  }
  var corObj = corObjetivo(pctObj);
  var frac = objetivo ? Math.max(0, Math.min(1, c.pessoal.saldoFimAno / objetivo)) : 0;
  var ang = Math.PI * (1 - frac);
  var gx = 100 + 78 * Math.cos(ang), gy = 100 - 78 * Math.sin(ang);
  var gauge = objetivo
    ? '<div class="carteira-objetivo">' +
      '<svg viewBox="0 0 200 112" role="img" aria-label="Objetivo de fim de ano ' + pct(pctObj) + '">' +
      '<path d="M22 100 A78 78 0 0 1 178 100" fill="none" stroke="rgba(23,23,19,.18)" stroke-width="17" stroke-linecap="round"/>' +
      '<path class="gauge-arco" d="M22 100 A78 78 0 0 1 ' + gx.toFixed(1) + ' ' + gy.toFixed(1) + '" fill="none" stroke="' + corObj + '" stroke-width="17" stroke-linecap="round"/>' +
      '<text class="gauge-valor" x="100" y="88" text-anchor="middle" font-size="30" font-weight="750" fill="' + corObj + '">' + pct(pctObj) + '</text></svg>' +
      '<p class="pequeno">Objetivo fim de ano <b class="num">' + eur(objetivo) + '</b><br>' +
      (c.pessoal.saldoFimAno >= objetivo
        ? 'Acima em <b class="num">' + eur(c.pessoal.saldoFimAno - objetivo) + '</b>'
        : 'Faltam <b class="num">' + eur(objetivo - c.pessoal.saldoFimAno) + '</b>') + '</p></div>'
    : '';
  var carteira = cartao('col-8 ini-carteira carteira',
    '<div class="carteira-flex"><div class="carteira-texto">' +
    '<p class="eyebrow">Saldo pessoal · ' + core.MESES_NOME[m] + ' ' + estado.anoAtivo + '</p>' +
    '<div class="grande num">' + eur(saldoP) + '</div>' +
    '<p class="mt pequeno">Saldo previsto no fim do ano <b class="num">' + eur(c.pessoal.saldoFimAno) + '</b></p>' +
    '<p class="pequeno">Rendimentos do ano <b class="num">' + eur(c.pessoal.rendimentosAno) + '</b> · Despesas <b class="num">' + eur(c.pessoal.despesasAno) + '</b></p>' +
    '</div>' + gauge + '</div>');

  var receber = cartao('col-4 ini-receber cartao-faixa',
    '<p class="eyebrow">Por receber</p>' +
    (porReceber.length
      ? '<div class="medio num">' + eur(c.trabalhos.porReceber) + '</div>' +
        '<p class="pequeno suave mt">' + porReceber.length + (porReceber.length === 1 ? ' trabalho' : ' trabalhos') + ' por receber</p>' +
        '<p class="mt">' + porReceber.slice(0,3).map(function(t){
            return '<span class="pill estado-' + esc(String(t.estado).replace(/\s/g,'')) + '">' + esc(t.estado) + '</span>';
          }).join(' ') + '</p>'
      : '<div class="medio">Tudo recebido</div><p class="pequeno suave mt">Sem trabalhos por receber.</p>') +
    '<div class="faixa-preta"><span>Previsto ' + eur(c.trabalhos.previsto) + '</span><b class="num">' + pct(c.trabalhos.previsto ? c.trabalhos.recebido / c.trabalhos.previsto : null) + ' recebido</b></div>');

  /* Conta conjunta: símbolo de casa (ícone do pacote gráfico) e
     mini-gráfico entradas vs despesas por mês, para o cartão não
     ficar vazio face à dimensão. */
  var iconeCasa = '<span class="icone-casa" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M4 11.3 12 4l8 7.3"/><path d="M6.3 9.3V20h11.4V9.3"/>' +
    '<path d="M12 17.6c-1.9-1.4-2.9-2.4-2.9-3.6 0-.9.7-1.6 1.5-1.6.6 0 1.1.3 1.4.8.3-.5.8-.8 1.4-.8.8 0 1.5.7 1.5 1.6 0 1.2-1 2.2-2.9 3.6Z"/></svg></span>';
  var maxCasa = Math.max.apply(null, c.casa.entradasMes.concat(c.casa.despesasMes).concat([1]));
  var miniCasa = '<div class="mini-barras" role="img" aria-label="Entradas e despesas da casa por mês">' +
    MESES.map(function(mes, k){
      var ent = c.casa.entradasMes[k], desp = c.casa.despesasMes[k];
      return '<span class="mini-mes' + (k===m?' sel':'') + '" title="' + core.MESES_NOME[k] +
        ': entradas ' + eur(ent) + ', despesas ' + eur(desp) + '">' +
        '<i class="ent" style="height:' + Math.max(2, ent/maxCasa*100) + '%"></i>' +
        '<i class="desp" style="height:' + Math.max(2, desp/maxCasa*100) + '%"></i></span>';
    }).join('') + '</div>' +
    '<div class="legenda-mini"><span><i class="ent"></i>Entradas</span>' +
    '<span><i class="desp"></i>Despesas</span>' +
    '<span class="suave">' + MESES[m] + ': <b class="num">' + eur(c.casa.entradasMes[m]) +
    '</b> / <b class="num">' + eur(c.casa.despesasMes[m]) + '</b></span></div>';
  var conjunta = cartao('col-4 ini-conjunta menta',
    '<div class="linha-flex"><p class="eyebrow">Conta conjunta · ' + core.MESES_NOME[m] + '</p>' + iconeCasa + '</div>' +
    '<div class="medio num">' + eur(c.casa.saldoMes[m]) + '</div>' +
    miniCasa +
    '<p class="pequeno mt">Custo real da casa (ano) <b class="num">' + eur(c.casa.custoRealAno) + '</b><br>' +
    'Média mensal <b class="num">' + eur(c.casa.custoRealMedia) + '</b></p>');

  /* Rendimentos vs despesas: barras agrupadas por mês (lima =
     rendimentos, bege escuro = despesas), sem alternância 6M/1A.
     Mês selecionável mantido (clique no grupo). */
  var maxFluxo = Math.max.apply(null,
    c.pessoal.rendimentosMes.concat(c.pessoal.despesasMes).concat([1]));
  var balancoSel = c.pessoal.rendimentosMes[m] - c.pessoal.despesasMes[m];
  var fluxo = cartao('col-5 ini-fluxo',
    '<div class="linha-flex"><div><p class="eyebrow">Rendimentos vs despesas · pessoal</p>' +
    '<h3>' + core.MESES_NOME[m] + ': rendimentos <span class="positivo num">' + eur(c.pessoal.rendimentosMes[m]) +
    '</span> · despesas <span class="num">' + eur(c.pessoal.despesasMes[m]) + '</span>' +
    ' · balanço <span class="' + classeBalanco(balancoSel, c.pessoal.rendimentosMes[m]) + ' num">' + eur(balancoSel) + '</span></h3></div>' +
    '<div class="legenda-mini"><span><i class="rend"></i>Rendimentos</span>' +
    '<span><i class="desp"></i>Despesas</span></div></div>' +
    '<div class="fluxo">' + MESES.map(function(mes, k){
      var rend = c.pessoal.rendimentosMes[k], desp = c.pessoal.despesasMes[k];
      return '<button class="mes' + (k===m?' sel':'') + '" data-mes="' + k +
        '" aria-pressed="' + (k===m) + '" title="' + core.MESES_NOME[k] +
        ': rendimentos ' + eur(rend) + ', despesas ' + eur(desp) + '">' +
        '<span class="par">' +
        '<span class="barra rend" style="height:' + Math.max(1.5, rend/maxFluxo*100) + '%"></span>' +
        '<span class="barra desp" style="height:' + Math.max(1.5, desp/maxFluxo*100) + '%"></span></span>' +
        '<span class="rotulo">' + mes + '</span></button>';
    }).join('') + '</div>' +
    '<p class="pequeno suave">Toca num mês para o selecionar.</p>');

  /* orçamento usado até ao mês selecionado */
  var rendAte = core.soma(c.pessoal.rendimentosMes.slice(0, m+1));
  var despAte = core.soma(c.pessoal.despesasMes.slice(0, m+1));
  var catsAte = c.pessoal.categorias.map(function(cat, idx){
    return { titulo: cat.titulo, valor: core.soma(cat.meses.slice(0, m+1)), cor: CORES[idx % CORES.length] };
  }).filter(function(x){ return x.valor > 0; }).sort(function(a,b){ return b.valor - a.valor; });
  function segmentada(itens, total){
    return '<div class="barra-seg">' + itens.map(function(x){
      return '<div style="width:' + (total ? x.valor/total*100 : 0) + '%;background:' + x.cor + '" title="' + esc(x.titulo) + '"></div>';
    }).join('') + '</div>' +
    '<div class="legenda">' + itens.slice(0,6).map(function(x){
      return '<div><i style="background:' + x.cor + '"></i><span class="legenda-nome" title="' + esc(x.titulo) + '">' + esc(x.titulo) + '</span>' +
        '<b>' + eur(x.valor) + ' · ' + pct(total ? x.valor/total : null) + '</b></div>';
    }).join('') + '</div>';
  }
  var orcamento = cartao('col-4 ini-orcamento',
    '<p class="eyebrow">Orçamento usado · até ' + core.MESES_NOME[m] + '</p>' +
    '<div class="medio num">' + pct(rendAte ? despAte/rendAte : null) + '</div>' +
    '<p class="pequeno suave mb">despesas face aos rendimentos do período</p>' +
    segmentada(catsAte, despAte));

  /* cartão refeição (compacto, a pedido do Ivan): saldo atual,
     ticks, texto do mês, média mensal de gasto e saldo estimado
     em dias. Sem mini-gráfico de saldo por mês nem carregado/
     gasto no ano — o cartão estava alto e, em ecrã inteiro,
     esticava os blocos laterais da linha. */
  var cartaoRef = c.pessoal.cartao;
  var ticksOn = Math.max(0, Math.min(24, Math.round(cartaoRef.saldoAtual / 300 * 24)));
  var gastoRefMes = cartaoRef.gastoRefeicoes.map(function(v,k){ return v + cartaoRef.gastoCasa[k]; });
  var mesesComGasto = gastoRefMes.slice(0, m+1).filter(function(v){ return v > 0; });
  var mediaGastoRef = mesesComGasto.length ? core.soma(mesesComGasto) / mesesComGasto.length : 0;
  var diasRef = mediaGastoRef > 0 ? Math.round(cartaoRef.saldoAtual / (mediaGastoRef / 30)) : null;
  var refeicao = cartao('col-3 ini-refeicao',
    '<p class="eyebrow">Cartão refeição</p>' +
    '<div class="medio num">' + eur(cartaoRef.saldoAtual) + '</div>' +
    '<div class="ticks">' + Array.from({length:24}, function(_,k){
      return '<i class="' + (k < ticksOn ? 'on' : '') + '"></i>'; }).join('') + '</div>' +
    '<p class="pequeno suave">' + core.MESES_NOME[m] + ': carregamento <b class="num">' + eur(cartaoRef.carregamento[m]) +
    '</b> · gasto em refeições <b class="num">' + eur(cartaoRef.gastoRefeicoes[m]) +
    '</b> · gasto em casa <b class="num">' + eur(cartaoRef.gastoCasa[m]) + '</b></p>' +
    '<div class="metricas-lista refeicao-metricas">' +
    '<div class="metrica"><i style="background:var(--orange)"></i>' +
    '<span class="metrica-texto"><b>Média mensal de gasto</b><small>refeições + casa, até ' +
    core.MESES_NOME[m].toLowerCase() + '</small></span>' +
    '<span class="metrica-valor num">' + eur(mediaGastoRef) + '</span></div>' +
    (diasRef != null
      ? '<div class="metrica"><i style="background:var(--lime-deep)"></i>' +
        '<span class="metrica-texto"><b>Saldo estimado para</b><small>ao ritmo médio de gasto</small></span>' +
        '<span class="metrica-valor num">≈ ' + diasRef + (diasRef === 1 ? ' dia' : ' dias') + '</span></div>'
      : '') +
    '</div>');

  /* evolução dos saldos (cartão preto) */
  var evolucao = cartao('col-5 ini-evolucao preto',
    '<p class="eyebrow">Evolução do saldo</p>' +
    '<div class="linha-flex"><h3>Pessoal <span class="num">' + eur(c.pessoal.saldoMes[m]) + '</span></h3>' +
    '<span class="pequeno" style="color:var(--mint)">Conjunta <b class="num">' + eur(c.casa.saldoMes[m]) + '</b></span></div>' +
    graficoLinhas([
      { valores: c.pessoal.saldoMes, cor: '#C6E265' },
      { valores: c.casa.saldoMes, cor: '#BFE8D2' }
    ], m));

  /* Métricas do ano ao lado da evolução (sem duplicar cartões):
     balanço médio, taxa de poupança, previsões por comprar e a
     parte do Ivan nas contribuições da casa. */
  var taxaPoupanca = c.pessoal.rendimentosAno
    ? c.pessoal.balancoAno / c.pessoal.rendimentosAno : null;
  var ivanCasaAno = core.soma(c.casa.contribuicoes.ivanTotal);
  var filipaCasaAno = core.soma(c.casa.contribuicoes.filipaConta);
  var pctIvanCasa = (ivanCasaAno + filipaCasaAno) > 0
    ? ivanCasaAno / (ivanCasaAno + filipaCasaAno) : null;
  function metrica(rotulo, valor, sub, cor, classeValor){
    return '<div class="metrica"><i style="background:' + cor + '"></i>' +
      '<span class="metrica-texto"><b>' + rotulo + '</b><small>' + sub + '</small></span>' +
      '<span class="metrica-valor num ' + (classeValor || '') + '">' + valor + '</span></div>';
  }
  var classeBalancoAno = classeBalanco(c.pessoal.balancoAno / 12,
                                        c.pessoal.rendimentosAno / 12);
  var metricas = cartao('col-3 ini-metricas',
    '<p class="eyebrow">Métricas do ano</p>' +
    '<div class="metricas-lista">' +
    metrica('Balanço médio mensal', eur(c.pessoal.balancoAno / 12),
            'rendimentos menos despesas', '#7FA832', classeBalancoAno) +
    metrica('Taxa de poupança', pct(taxaPoupanca),
            'do rendimento do ano', '#2E7D5B', classeBalancoAno) +
    metrica('Previsões por comprar', eur(c.previsoes.totalPrevisto),
            'compras e obras previstas', '#FFB84D') +
    metrica('A tua parte da casa', pct(pctIvanCasa),
            'das contribuições do ano', '#FF7A45') +
    '</div>');

  /* Grelha sem buracos. PC: 8+4 / 4+5+3 (conjunta, rendimentos
     vs despesas mais estreito, cartão refeição ao lado) /
     4+5+3 (orçamento, evolução encurtada, métricas ao lado).
     Tablet (CSS .grelha-inicio): 8+4 / 6+6 / 6+6 / 7+5.
     Telemóvel: tudo empilha a 12. Sem cartão de objetivo:
     gauge integrado na carteira. */
  return '<div class="grelha grelha-inicio">' + carteira + receber + conjunta + fluxo +
         refeicao + orcamento + evolucao + metricas + '</div>';
}

function graficoLinhas(series, mesSelIdx){
  var W = 560, H = 210, pad = 24;
  var todos = [];
  series.forEach(function(s){ todos = todos.concat(s.valores); });
  var min = Math.min.apply(null, todos.concat([0])), max = Math.max.apply(null, todos.concat([1]));
  var x = function(k){ return pad + k * (W - pad*2) / 11; };
  var y = function(v){ return H - pad - (v - min) / (max - min || 1) * (H - pad*2); };
  var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" ' +
    'style="display:block;max-height:250px;margin:0 auto" role="img" aria-label="Evolução dos saldos">';
  series.forEach(function(s, si){
    var pontos = s.valores.map(function(v,k){ return x(k).toFixed(1) + ',' + y(v).toFixed(1); }).join(' ');
    if (si === 0) svg += '<polygon points="' + x(0) + ',' + (H-pad) + ' ' + pontos + ' ' + x(11) + ',' + (H-pad) +
      '" fill="rgba(198,226,101,.16)"/>';
    svg += '<polyline points="' + pontos + '" fill="none" stroke="' + s.cor + '" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>';
    svg += '<circle cx="' + x(mesSelIdx) + '" cy="' + y(s.valores[mesSelIdx]) + '" r="6" fill="' + s.cor + '" stroke="#171713" stroke-width="2"/>';
  });
  MESES.forEach(function(mes,k){
    svg += '<text x="' + x(k) + '" y="' + (H-6) + '" text-anchor="middle" font-size="12" font-weight="700" fill="' +
      (k === mesSelIdx ? '#FFFFFF' : '#A39B8C') + '">' + mes + '</text>';
  });
  return svg + '</svg>';
}

/* ================= Pessoal / Casa ================= */
function editavel(folha, bloco, linha, idxLinha){
  if (linha.tipo === 'total' || linha.tipo === 'calculado') return false;
  if (bloco.id === 'resumo' || bloco.id === 'total_despesas') return false;
  if (folha === 'casa' && bloco.id === 'entradas' && idxLinha === 1) return false; /* Ivan automática */
  if (linha.tipo === 'titulo'){
    return MESES.some(function(m){ return linha.meses[m] && linha.meses[m].origem === 'entrada'; });
  }
  return true;
}
function nomeLinha(linha){
  if (linha.nome) return linha.nome;
  /* Lançamentos (um valor por célula: combustível, portagens, Lara,
     restauração) não têm rubrica à esquerda — só valores. Um nome
     antigo guardado nos dados continua a mostrar-se, sem se perder. */
  if (linha.tipo === 'valor_por_celula') return '';
  return linha.rotulo_original || '(linha livre)';
}
/* Linhas que o Ivan pode renomear/eliminar: livres, lançamentos e
   rubricas existentes (ex.: Compras e Outros), incluindo as vindas
   do Excel. Títulos, totais e calculadas ficam bloqueados, tal como
   as linhas estruturais que o motor de cálculo procura pelo nome
   (contribuições, total/minha parte da Lara, cartão, acertos). */
var LINHAS_PROTEGIDAS = ['Total pago (100%)', 'Minha parte', 'Saldo inicial',
  'Carregamento', 'Gasto em casa', 'Saldo final', 'Gasto em refeições',
  'Saldo da conta', 'Rendimentos', 'Despesas', 'Balanço do mês',
  'Entradas', 'Ordenado Filipa', 'A reter (contribuição)',
  'Filipa → Casa', 'Casa → Filipa', 'Ajuste', 'A transferir para a Filipa',
  'Filipa · contribuição'];
function linhaGerivel(bloco, linha){
  if (bloco.id === 'resumo' || bloco.id === 'total_despesas' ||
      bloco.id === 'cartao_refeicao' || bloco.id === 'acertos_filipa') return false;
  if (linha.nome && LINHAS_PROTEGIDAS.indexOf(linha.nome) >= 0) return false;
  if (bloco.id === 'entradas' && linha.nome && /contribui/i.test(linha.nome)) return false;
  return linha.tipo === 'livre' || linha.tipo === 'valor_por_celula' ||
    linha.tipo === 'rubrica';
}
/* Linhas livres e rubricas renomeiam-se. Lançamentos só se eliminam. */
function linhaRenomeavel(bloco, linha){
  return linhaGerivel(bloco, linha) &&
    (linha.tipo === 'livre' || linha.tipo === 'rubrica');
}
/* Despesas Lara (e Restauração, mesma lógica): sem rubrica por linha
   nem coluna esquerda larga (só o ✕ discreto), mas cada
   lançamento/entrada pode dizer o que foi a despesa (descrição curta
   guardada na célula, ex.: «sapatilhas»), visível em texto pequeno
   por baixo do valor na própria célula. */
function blocoComDescricao(bloco){
  return bloco.id === 'despesas_lara' || bloco.id === 'restauracao';
}
function linhaTemValores(linha){
  return MESES.some(function(m){
    var cel = linha.meses && linha.meses[m];
    return cel && cel.origem === 'entrada' && (cel.valor != null || cel.expressao);
  });
}
function eliminarLinha(folha, bloco, idxLinha, nomeMostrado){
  var linha = bloco.linhas[idxLinha];
  if (!linha || !linhaGerivel(bloco, linha)) return false;
  if (linhaTemValores(linha) &&
      !confirm('Eliminar a linha "' + nomeMostrado + '"? Tem valores registados e eles perdem-se.'))
    return false;
  bloco.linhas.splice(idxLinha, 1);
  guardar(true); render(); toast('Linha eliminada.');
  return true;
}
function vistaFolha(folha, c){
  var d = dados()[folha], calcFolha = c[folha], m = mesSel;
  var ehPessoal = folha === 'pessoal';
  var entradasMes = ehPessoal ? c.pessoal.rendimentosMes : c.casa.entradasMes;
  var despesasMes = calcFolha.despesasMes;
  var html = '<div class="resumo-mini">' +
    [['' + (ehPessoal ? 'Rendimentos' : 'Entradas') + ' · ' + core.MESES_NOME[m], entradasMes[m]],
     ['Despesas · ' + core.MESES_NOME[m], despesasMes[m]],
     ['Balanço do mês', calcFolha.balancoMes[m]],
     ['Saldo da conta', calcFolha.saldoMes[m]]].map(function(par, i){
      return '<div class="mini surge" style="--i:' + i + '"><p class="eyebrow">' + par[0] +
        '</p><div class="valor num' + (par[1] < 0 ? ' negativo' : '') + '">' + eur(par[1]) + '</div></div>';
    }).join('') + '</div>';
  html += '<p class="pequeno suave mb">Toca numa célula para registar o valor — aceita somas tipo <b>12,5+30</b>. ' +
    'Nas linhas e rubricas, <b>✎</b> renomeia e <b>✕</b> elimina (totais e linhas calculadas ficam protegidos). ' +
    (ehPessoal ? 'Na Lara e na Restauração, cada lançamento pode ter uma descrição do que foi a despesa. ' : '') +
    'Mês selecionado: <b>' + core.MESES_NOME[m] + '</b> (muda no Início, no fluxo mensal).</p>';

  d.blocos.forEach(function(bloco, bi){
    if (bloco.id === 'resumo' || bloco.id === 'previsao') return;
    var calcBloco = calcFolha.blocos[bloco.id];
    var aberto = !!blocosAbertos[chaveBloco(folha, bloco.id)] ||
      !!(destaque && destaque.folha === folha && destaque.bloco === bloco.id);
    var totalBloco = calcBloco ? calcBloco.totalBloco.total : 0;
    var semRubrica = blocoComDescricao(bloco);
    html += '<section class="cartao bloco surge' + (aberto ? '' : ' fechado') + '" style="--i:' + Math.min(bi+2, 14) + '">' +
      '<button class="bloco-cabeca" data-folha="' + folha + '" data-bloco="' + bloco.id + '" aria-expanded="' + aberto + '">' +
      '<h3>' + esc(tituloBloco(bloco)) + '</h3>' +
      '<span class="total num">' + eur(totalBloco) + '</span><span class="seta">▾</span></button>' +
      '<div class="bloco-corpo"><div class="tabela-wrap"><table class="grelha-valores' +
      (semRubrica ? ' sem-rubrica' : '') + '">' +
      (semRubrica
        ? '<colgroup><col class="col-acoes"><col span="12"><col class="col-total"></colgroup>'
        : '') +
      '<thead><tr><th>' + (semRubrica ? '' : 'Rubrica') + '</th>' +
      MESES.map(function(mes,k){ return '<th class="' + (k===m?'sel':'') + '">' + mes + '</th>'; }).join('') +
      '<th>TOTAL</th></tr></thead><tbody>';
    /* Subsecções: segmentos entre totais. Num bloco com vários
       subtotais (Automóvel: Combustível, Portagens, Manutenção e
       outros), a primeira linha de cada segmento, se for uma rubrica
       sem valores, é o sub-cabeçalho da subsecção — com o seu próprio
       botão para adicionar linhas nessa subsecção. */
    var segmentos = [], inicioSeg = 0;
    bloco.linhas.forEach(function(l, i){
      if (l.tipo === 'titulo') inicioSeg = i + 1;
      if (l.tipo === 'total'){ segmentos.push({ inicio:inicioSeg, fim:i }); inicioSeg = i + 1; }
    });
    var subseccoes = segmentos.filter(function(seg){ return seg.fim > seg.inicio; });
    var temSubseccoes = subseccoes.length > 1;
    var cabecalhos = {};
    if (temSubseccoes) subseccoes.forEach(function(seg){
      var primeira = bloco.linhas[seg.inicio];
      if (primeira && primeira.tipo === 'rubrica' && !linhaTemValores(primeira)){
        var temLancamentos = bloco.linhas.slice(seg.inicio, seg.fim)
          .some(function(l){ return l.tipo === 'valor_por_celula'; });
        cabecalhos[seg.inicio] = { antesDe: seg.fim,
          tipoNova: temLancamentos ? 'valor_por_celula' : 'livre' };
      }
    });
    bloco.linhas.forEach(function(linha, li){
      var calcLinha = calcBloco.linhas[li];
      if (cabecalhos[li]){
        html += '<tr class="subcabeca"><td>' + esc(linha.nome || '') + '</td><td colspan="12"></td>' +
          '<td><button class="btn pequeno-btn btn-subseccao" data-adicionar-linha="' + bloco.id +
          '" data-folha="' + folha + '" data-antes-de="' + cabecalhos[li].antesDe +
          '" data-tipo-linha="' + cabecalhos[li].tipoNova + '">+ Linha</button></td></tr>';
        return;
      }
      if (linha.tipo === 'titulo' && !editavel(folha, bloco, linha, li)){
        if (li === 0) return; /* título do bloco já está no cabeçalho */
        html += '<tr class="subcabeca"><td>' + esc(linha.nome || '') + '</td><td colspan="13"></td></tr>';
        return;
      }
      var podeEditar = editavel(folha, bloco, linha, li);
      var ehDestaque = destaque && destaque.folha === folha && destaque.bloco === bloco.id && destaque.linha === li;
      var gerivel = linhaGerivel(bloco, linha);
      var renomeavel = linhaRenomeavel(bloco, linha);
      var botaoEliminar = '<button type="button" class="btn-linha perigo" data-eliminar-linha="' + li +
        '" data-folha="' + folha + '" data-bloco="' + bloco.id + '" data-nome="' +
        esc(semRubrica ? 'lançamento' : (nomeLinha(linha) || 'lançamento')) +
        '" title="Eliminar linha" aria-label="Eliminar linha">✕</button>';
      html += '<tr class="' + (linha.tipo === 'total' ? 'total' : '') + (ehDestaque ? ' destaque' : '') +
        '" id="linha-' + folha + '-' + bloco.id + '-' + li + '">' +
        (semRubrica
          /* Sem coluna de rubrica: só o ✕ discreto (totais/calculadas
             levam o rótulo por baixo do valor na coluna TOTAL). */
          ? '<td title="' + esc(linha.nota || '') + '">' + (gerivel ? botaoEliminar : '') + '</td>'
          : '<td title="' + esc(linha.nota || '') + '"><span class="nome-linha">' +
            esc(nomeLinha(linha)) + '</span>' +
            (gerivel
              ? '<span class="acoes-linha">' +
                (renomeavel
                  ? '<button type="button" class="btn-linha" data-renomear-linha="' + li + '" data-folha="' + folha +
                    '" data-bloco="' + bloco.id + '" title="Renomear linha" aria-label="Renomear linha">✎</button>'
                  : '') + botaoEliminar + '</span>'
              : (podeEditar ? '' : ' <span class="cadeado" title="Calculado automaticamente">🔒</span>')) +
            '</td>');
      MESES.forEach(function(mes, k){
        var v = calcLinha.meses[k];
        var celula = linha.meses[mes];
        var temValor = celula && celula.origem === 'entrada' && celula.valor != null;
        var descricao = semRubrica && celula && celula.descricao ? celula.descricao : '';
        var mostrar = (linha.tipo === 'total' || linha.tipo === 'calculado' || !podeEditar || temValor) ? v : null;
        html += '<td class="celula num' + (k===m?' sel':'') + (v<0?' negativo':'') +
          '" data-folha="' + folha + '" data-bloco="' + bloco.id + '" data-linha="' + li + '" data-mes="' + k + '"' +
          (descricao ? ' title="' + esc(descricao) + '"' : '') + '>' +
          (semRubrica
            /* Descrição por baixo do valor; a linha de descrição é
               sempre reservada para a altura ser uniforme. */
            ? '<span class="valor-celula">' + core.num(mostrar) + '</span>' +
              '<span class="descricao-celula">' + esc(descricao) + '</span>'
            : core.num(mostrar)) + '</td>';
      });
      var totalMostrar = (linha.nome === 'Saldo da conta' || linha.nome === 'Saldo inicial' || linha.nome === 'Saldo final')
        ? calcLinha.meses[11] : calcLinha.total;
      var rotuloTotal = semRubrica && (linha.tipo === 'total' || linha.tipo === 'calculado')
        ? (linha.nome || '') : '';
      html += '<td class="num"' + (rotuloTotal ? ' title="' + esc(rotuloTotal) + '"' : '') + '>' +
        (semRubrica
          ? '<span class="valor-celula"><b>' + core.num(totalMostrar) + '</b></span>' +
            '<span class="descricao-celula rotulo-total">' + esc(rotuloTotal) + '</span>'
          : '<b>' + core.num(totalMostrar) + '</b>') + '</td></tr>';
    });
    var soLancamentos = bloco.linhas.some(function(l){ return l.tipo === 'valor_por_celula'; }) &&
      !bloco.linhas.some(function(l){ return l.tipo === 'livre'; });
    html += '</tbody></table></div>' +
      (bloco.id !== 'total_despesas' && !temSubseccoes
        ? '<p style="padding:0 22px 18px"><button class="btn pequeno-btn" data-adicionar-linha="' + bloco.id +
          '" data-folha="' + folha + '" data-tipo-linha="' +
          (soLancamentos ? 'valor_por_celula' : 'livre') + '">' +
          (soLancamentos ? '+ Lançamento' : '+ Linha') + '</button></p>' : '') +
      '</div></section>';
  });
  return html;
}
function tituloBloco(bloco){
  /* Título guardado nos dados pode estar desatualizado (Excel antigo). */
  if (bloco.id === 'creditos') return 'Créditos, Taxas e Impostos';
  var t = bloco.titulo || bloco.id;
  return t.charAt(0) + t.slice(1).toLowerCase();
}

/* ================= Trabalhos ================= */
function vistaTrabalhos(c){
  var d = dados();
  var lista = d.trabalhos.slice().sort(function(a,b){ return String(b.data).localeCompare(String(a.data)); });
  var html = '<div class="grelha">' +
    [['Previsto', c.trabalhos.previsto, ''], ['Recebido', c.trabalhos.recebido, 'menta'],
     ['Por receber', c.trabalhos.porReceber, '']].map(function(par, i){
      return '<section class="cartao col-4 surge cartao-faixa ' + par[2] + '" style="--i:' + i + '"><p class="eyebrow">' + par[0] +
        '</p><div class="medio num">' + eur(par[1]) + '</div>' +
        (par[0] === 'Por receber' && par[1] > 0
          ? '<div class="faixa-preta"><span>' + c.trabalhos.porReceberLista.length + ' por receber</span><b>' +
            pct(c.trabalhos.previsto ? c.trabalhos.recebido/c.trabalhos.previsto : null) + ' recebido</b></div>' : '') +
        '</section>';
    }).join('') + '</div>';
  html += '<section class="cartao surge mt" style="--i:3"><div class="linha-flex mb"><h3>Trabalhos</h3>' +
    '<button class="btn primario pequeno-btn" id="btn-novo-trabalho">+ Trabalho</button></div>' +
    '<p class="pequeno suave mb">Toca num trabalho para editar. Toca na pill de estado para o avançar. ' +
    'Um trabalho pago não lança sozinho nos Rendimentos — como no Excel, é manual.</p>' +
    '<div class="tabela-wrap" style="padding:0"><table class="trabalhos"><thead><tr>' +
    '<th>Data</th><th>Tipo</th><th>Entidade</th><th class="esconde-mobile">Local</th>' +
    '<th style="text-align:right">Valor</th><th class="esconde-mobile">Fatura</th><th>Estado</th></tr></thead><tbody>' +
    lista.map(function(t){
      var idx = d.trabalhos.indexOf(t);
      return '<tr data-trabalho="' + idx + '"><td class="num">' + esc(formatarData(t.data)) + '</td><td>' + esc(t.tipo) +
        '</td><td>' + esc(t.entidade) + '</td><td class="esconde-mobile">' + esc(t.local) +
        '</td><td class="valor num">' + eur(t.valor) + '</td><td class="esconde-mobile">' + esc(t.fatura) +
        '</td><td><button class="pill estado-' + esc(String(t.estado).replace(/\s/g,'')) +
        '" data-estado="' + idx + '" title="Avançar estado">' + esc(t.estado) + '</button></td></tr>';
    }).join('') + '</tbody></table></div></section>';

  html += '<section class="cartao surge mt" style="--i:4"><div class="linha-flex mb"><h3>Dados de faturação</h3>' +
    '<button class="btn pequeno-btn" id="btn-nova-faturacao">+ Entidade</button></div>' +
    (d.dados_faturacao.length
      ? '<div class="tabela-wrap" style="padding:0"><table class="trabalhos"><thead><tr><th>NIF</th><th>Entidade</th><th class="esconde-mobile">Morada</th></tr></thead><tbody>' +
        d.dados_faturacao.map(function(f, i){
          return '<tr data-faturacao="' + i + '"><td class="num">' + esc(f.nif || '–') + '</td><td>' + esc(f.entidade) +
            '</td><td class="esconde-mobile">' + esc(f.morada || '–') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
      : '<p class="vazio">Sem dados de faturação.</p>') + '</section>';
  return html;
}
function formatarData(iso){
  if (!iso) return '–';
  var p = String(iso).slice(0,10).split('-');
  return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : iso;
}

/* ================= Painéis ================= */
function tabelaMensal(linhas){
  return '<div class="tabela-wrap" style="padding:0"><table class="grelha-valores"><thead><tr><th></th>' +
    MESES.map(function(mes,k){ return '<th class="' + (k===mesSel?'sel':'') + '">' + mes + '</th>'; }).join('') +
    '<th>TOTAL</th></tr></thead><tbody>' +
    linhas.map(function(l){
      /* Linha de balanço: cor por mês face à referência desse mês
         (rendimentos/entradas); total face à referência do ano.
         Linha de saldo: só negativo em terracota. */
      function classeCelula(v, k){
        if (l.balanco) return classeBalanco(v, l.referencia ? l.referencia[k] : null);
        if (l.saldo) return classeSaldo(v);
        return '';
      }
      var totalAno = l.totalAno != null ? l.totalAno : core.soma(l.meses);
      var classeTotal = l.balanco
        ? classeBalanco(totalAno, l.referencia ? core.soma(l.referencia) : null)
        : (l.saldo ? classeSaldo(totalAno) : '');
      return '<tr class="' + (l.total ? 'total' : '') + (l.balanco ? ' balanco' : '') + '"><td>' + esc(l.nome) + '</td>' +
        l.meses.map(function(v,k){
          var cl = classeCelula(v, k);
          return '<td class="num' + (k===mesSel?' sel':'') + (cl ? ' ' + cl : '') + '">' + core.num(v) + '</td>';
        }).join('') +
        '<td class="num' + (classeTotal ? ' ' + classeTotal : '') + '"><b>' + core.num(totalAno) + '</b></td></tr>';
    }).join('') + '</tbody></table></div>';
}
function barrasCategoria(itens){
  var max = Math.max.apply(null, itens.map(function(x){ return Math.abs(x.total); }).concat([1]));
  var total = core.soma(itens.map(function(x){ return x.total; }));
  return itens.map(function(x, i){
    return '<div class="cat-linha"><span>' + esc(x.titulo) + '</span>' +
      '<span class="cat-barra"><i style="width:' + Math.abs(x.total)/max*100 + '%;background:' + CORES[i % CORES.length] + '"></i></span>' +
      '<b class="num">' + eur(x.total) + ' · ' + pct(total ? x.total/total : null) + '</b></div>';
  }).join('');
}
function vistaPaineis(c){
  var d = dados(), def = d.definicoes;
  var comprasBloco = core.blocoPorId(d.casa, 'compras');
  var lojas = comprasBloco.linhas.filter(function(l){ return l.tipo !== 'total' && l.tipo !== 'titulo' || l.nome === 'LIDL' || l.nome === 'ALDI'; })
    .map(function(l, i){
      var idx = comprasBloco.linhas.indexOf(l);
      return { titulo: l.nome || '(linha livre)', total: c.casa.blocos.compras.linhas[idx].total };
    }).filter(function(x){ return x.total !== 0; }).sort(function(a,b){ return b.total - a.total; });
  var contrib = c.casa.contribuicoes;
  var i = 0;
  function cartao(classe, conteudo){ return '<section class="cartao surge ' + classe + '" style="--i:' + (i++) + '">' + conteudo + '</section>'; }

  return '<div class="grelha">' +
    cartao('col-12', '<p class="eyebrow">Painel Pessoal</p><div class="linha-flex">' +
      '<span>Saldo inicial <b class="num">' + eur(def.saldo_inicial_pessoal) + '</b></span>' +
      '<span>Rendimentos <b class="num">' + eur(c.pessoal.rendimentosAno) + '</b></span>' +
      '<span>Despesas <b class="num">' + eur(c.pessoal.despesasAno) + '</b></span>' +
      '<span>Balanço <b class="num ' + classeBalanco(c.pessoal.balancoAno / 12, c.pessoal.rendimentosAno / 12) + '">' + eur(c.pessoal.balancoAno) + '</b></span>' +
      '<span>Saldo fim de ano <b class="num ' + classeSaldo(c.pessoal.saldoFimAno) + '">' + eur(c.pessoal.saldoFimAno) + '</b></span>' +
      '<span>Objetivo <b class="num">' + eur(def.objetivo_saldo_fim_ano_pessoal) + '</b> (' +
      pct(def.objetivo_saldo_fim_ano_pessoal ? c.pessoal.saldoFimAno/def.objetivo_saldo_fim_ano_pessoal : null) + ')</span></div>') +
    cartao('col-12', '<h3 class="mb">Resumo mensal pessoal</h3>' + tabelaMensal([
      { nome:'Rendimentos', meses:c.pessoal.rendimentosMes },
      { nome:'Despesas', meses:c.pessoal.despesasMes },
      { nome:'Balanço do mês', meses:c.pessoal.balancoMes, balanco:true, referencia:c.pessoal.rendimentosMes },
      { nome:'Saldo acumulado', meses:c.pessoal.saldoMes, total:true, saldo:true, totalAno:c.pessoal.saldoFimAno }
    ])) +
    cartao('col-6', '<h3 class="mb">Despesas por categoria</h3>' + barrasCategoria(c.pessoal.categorias)) +
    cartao('col-6', '<h3 class="mb">Rendimentos por tipo</h3>' + barrasCategoria(
      core.blocoPorId(d.pessoal,'rendimentos').linhas
        .filter(function(l){ return l.tipo === 'rubrica' || l.tipo === 'livre'; })
        .map(function(l){
          var idx = core.blocoPorId(d.pessoal,'rendimentos').linhas.indexOf(l);
          return { titulo: l.nome || '(linha livre)', total: c.pessoal.blocos.rendimentos.linhas[idx].total };
        }).filter(function(x){ return x.total !== 0; }).sort(function(a,b){ return b.total-a.total; }))) +
    cartao('col-12 menta', '<p class="eyebrow">Painel Casa · conta conjunta</p><div class="linha-flex">' +
      '<span>Saldo inicial <b class="num">' + eur(def.saldo_inicial_conjunta) + '</b></span>' +
      '<span>Entradas <b class="num">' + eur(c.casa.entradasAno) + '</b></span>' +
      '<span>Despesas <b class="num">' + eur(c.casa.despesasAno) + '</b></span>' +
      '<span>Saldo <b class="num ' + classeSaldo(c.casa.saldoFimAno) + '">' + eur(c.casa.saldoFimAno) + '</b></span>' +
      '<span>Custo real da casa <b class="num">' + eur(c.casa.custoRealAno) + '</b> (média ' + eur(c.casa.custoRealMedia) + '/mês)</span></div>') +
    cartao('col-12', '<h3 class="mb">Resumo mensal casa</h3>' + tabelaMensal([
      { nome:'Entradas', meses:c.casa.entradasMes },
      { nome:'Despesas', meses:c.casa.despesasMes },
      { nome:'Balanço do mês', meses:c.casa.balancoMes, balanco:true, referencia:c.casa.entradasMes },
      { nome:'Saldo da conta', meses:c.casa.saldoMes, total:true, saldo:true, totalAno:c.casa.saldoFimAno }
    ])) +
    cartao('col-12', '<h3 class="mb">Contribuições</h3>' + tabelaMensal([
      { nome:(def.nome_1 || 'Ivan') + ' · conta', meses:contrib.ivanConta },
      { nome:(def.nome_1 || 'Ivan') + ' · cartão refeição em casa', meses:contrib.ivanCartao },
      { nome:(def.nome_1 || 'Ivan') + ' · total', meses:contrib.ivanTotal, total:true },
      { nome:(def.nome_2 || 'Filipa') + ' · conta', meses:contrib.filipaConta },
      { nome:'Reembolsos / outros', meses:contrib.reembolsosOutros },
      { nome:'% do ' + (def.nome_1 || 'Ivan') + ' no total',
        meses:contrib.pctIvan.map(function(v){ return v == null ? 0 : Math.round(v*100); }),
        totalAno: (function(){ var t = core.soma(contrib.ivanTotal) + core.soma(contrib.filipaConta);
          return t ? Math.round(core.soma(contrib.ivanTotal)/t*100) : 0; })() }
    ]) + '<p class="pequeno suave">A última linha está em percentagem. O cartão refeição gasto em casa conta na contribuição real e no custo real da casa.</p>') +
    cartao('col-6', '<h3 class="mb">Despesas casa por categoria</h3>' + barrasCategoria(c.casa.categorias)) +
    cartao('col-6', '<h3 class="mb">Compras por loja</h3>' + barrasCategoria(lojas)) +
    cartao('col-12', '<div class="linha-flex mb"><h3>Previsão de compras e obras</h3>' +
      '<button class="btn pequeno-btn" id="btn-nova-previsao">+ Item</button></div>' +
      '<p class="pequeno suave mb">Total previsto (estado Previsto): <b class="num">' + eur(c.previsoes.totalPrevisto) + '</b></p>' +
      (d.previsao_compras_obras.length
        ? '<div class="tabela-wrap" style="padding:0"><table class="trabalhos"><thead><tr><th>Item</th><th style="text-align:right">Valor</th><th>Estado</th><th class="esconde-mobile">Nota</th></tr></thead><tbody>' +
          d.previsao_compras_obras.map(function(p, idx){
            return '<tr data-previsao="' + idx + '"><td>' + esc(p.item) + '</td><td class="valor num">' + eur(p.valor) +
              '</td><td><span class="pill">' + esc(p.estado) + '</span></td><td class="esconde-mobile">' + esc(p.nota || '–') + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<p class="vazio">Sem previsões.</p>')) +
    '</div>';
}

/* ================= Definições e dados ================= */
function vistaDefinicoes(c){
  var def = dados().definicoes;
  function campo(id, rotulo, valor, tipo, passo){
    return '<div class="campo"><label for="def-' + id + '">' + rotulo + '</label>' +
      '<input id="def-' + id + '" type="' + (tipo || 'text') + '" value="' + esc(valor == null ? '' : valor) + '"' +
      (passo ? ' step="' + passo + '"' : '') + '></div>';
  }
  return '<div class="grelha">' +
    '<section class="cartao col-6 surge" style="--i:0"><p class="eyebrow">Definições · ' + estado.anoAtivo + '</p>' +
    campo('saldo_inicial_pessoal','Saldo inicial · pessoal (€)', def.saldo_inicial_pessoal,'number','0.01') +
    campo('objetivo_saldo_fim_ano_pessoal','Objetivo de saldo no fim do ano · pessoal (€)', def.objetivo_saldo_fim_ano_pessoal,'number','0.01') +
    campo('saldo_inicial_conjunta','Saldo inicial · conta conjunta (€)', def.saldo_inicial_conjunta,'number','0.01') +
    campo('nome_1','Nome 1', def.nome_1) + campo('nome_2','Nome 2', def.nome_2) +
    campo('percentagem','Minha parte nas despesas da Lara (%)',
      def.percentagem_minha_parte_lara == null ? '' : Math.round(def.percentagem_minha_parte_lara*1000)/10,'number','0.1') +
    '<div class="editor-acoes"><button class="btn primario" id="btn-guardar-definicoes">Guardar definições</button></div>' +
    (def.notas && def.notas.length ? '<p class="pequeno suave mt">' + def.notas.map(esc).join('<br>') + '</p>' : '') +
    '</section>' +
    '<section class="cartao col-6 surge" style="--i:1"><p class="eyebrow">Dados</p>' +
    '<p class="pequeno suave">Os dados vivem no ficheiro JSON' +
    (ficheiroFonte ? ' <b>' + esc(ficheiroFonte) + '</b>' : '') +
    ' — a app abre sempre limpa e pede esse ficheiro; nada fica embutido ' +
    'nem guardado no browser como fonte. Com o guardado automático ativo, cada alteração ' +
    'escreve no JSON (ex.: na pasta do Google Drive, para os outros PCs o apanharem). ' +
    'Importar o Excel substitui os dados do ano desse ficheiro (com confirmação).</p>' +
    '<p class="pequeno" id="autoexport-detalhe" style="font-weight:650"></p>' +
    '<p class="pequeno" id="backup-detalhe" style="font-weight:650"></p>' +
    (autoSuportado()
      ? '<div class="editor-acoes" style="flex-direction:column;align-items:stretch">' +
        (auto.estado === 'conflito'
          ? '<button class="btn primario" id="btn-auto-importar">Importar dados do ficheiro (mais recentes)</button>' +
            '<button class="btn perigo" id="btn-auto-sobrescrever">Sobrescrever ficheiro com dados deste aparelho</button>'
          : '') +
        (auto.estado === 'permissao'
          ? '<button class="btn primario" id="btn-auto-retomar">Retomar guardado automático</button>' : '') +
        '<button class="btn" id="btn-auto-ativar">' +
        (auto.handle ? 'Alterar ficheiro de guardado automático' : 'Ativar guardado automático em ficheiro…') +
        '</button>' +
        (auto.handle ? '<button class="btn perigo" id="btn-auto-desativar">Desativar guardado automático</button>' : '') +
        '</div>' +
        '<p class="pequeno suave">Escolhe uma vez o ficheiro (sugestão: <b>controlo-despesas.json</b> na pasta ' +
        'do Drive). Guarda todos os anos. Ao abrir noutro PC, ativa o mesmo ficheiro: se ele tiver dados ' +
        'mais recentes, a app avisa antes de sobrescrever. Ao reabrir com permissão, a app ' +
        'carrega esse JSON sem pedir outra vez; sem permissão, pede um clique em «Continuar».</p>'
      : '<p class="pequeno suave"><b>Este browser não suporta guardado automático em ficheiro</b> ' +
        '(Firefox/Zen e Safari não têm esta API). Ao abrir, a app pede o JSON; no fim de cada ' +
        'sessão, exporta o backup completo abaixo para a pasta do Drive, substituindo o anterior. ' +
        'Para guardado automático, abre a app no Chrome ou Edge.</p>') +
    '<div class="editor-acoes" style="flex-direction:column;align-items:stretch">' +
    '<button class="btn" id="btn-importar-excel">Importar Excel (Orcamento_AAAA.xlsx)</button>' +
    '<button class="btn" id="btn-importar-json">Importar JSON (ano ou backup)</button>' +
    '<button class="btn" id="btn-exportar-ano">Exportar JSON do ano ' + estado.anoAtivo + '</button>' +
    '<button class="btn" id="btn-exportar-backup">Exportar backup completo (todos os anos)</button>' +
    '<button class="btn" id="btn-exportar-csv">Exportar CSV (entradas + trabalhos)</button>' +
    '<button class="btn" id="btn-novo-ano">Criar ano seguinte</button>' +
    '</div></section></div>';
}

/* ================= Editor ================= */
var editorGuardar = null;
function abrirEditor(eyebrow, titulo, corpoHtml, aoGuardar, aoAbrir){
  document.getElementById('editor-eyebrow').textContent = eyebrow;
  document.getElementById('editor-titulo').textContent = titulo;
  document.getElementById('editor-corpo').innerHTML = corpoHtml;
  document.getElementById('editor-fundo').hidden = false;
  editorGuardar = aoGuardar;
  if (aoAbrir) aoAbrir();
  var primeiro = document.querySelector('#editor-corpo input, #editor-corpo select');
  if (primeiro) setTimeout(function(){ primeiro.focus(); primeiro.select && primeiro.select(); }, 60);
}
function fecharEditor(){
  document.getElementById('editor-fundo').hidden = true;
  editorGuardar = null;
}
function botoesEditor(extra){
  return '<div class="editor-acoes"><button class="btn primario" id="editor-guardar">Guardar</button>' +
    (extra || '') + '<button class="btn" id="editor-cancelar">Cancelar</button></div>';
}
function ligarBotoesEditor(){
  document.getElementById('editor-guardar').addEventListener('click', function(){
    if (editorGuardar && editorGuardar() !== false){ fecharEditor(); render(); }
  });
  var cancelar = document.getElementById('editor-cancelar');
  if (cancelar) cancelar.addEventListener('click', fecharEditor);
}

function abrirEditorCelula(folha, blocoId, idxLinha, mes){
  var bloco = core.blocoPorId(dados()[folha], blocoId);
  var linha = bloco.linhas[idxLinha];
  if (!editavel(folha, bloco, linha, idxLinha)){
    toast('Valor calculado automaticamente a partir das entradas.');
    return;
  }
  if (blocoId === 'cartao_refeicao' && linha.nome === 'Saldo inicial' && mes > 0){
    toast('O saldo inicial de cada mês vem do saldo final do mês anterior.');
    return;
  }
  var cel = linha.meses[MESES[mes]] || { valor:null, origem:'vazio' };
  var textoInicial = cel.expressao != null ? String(cel.expressao).replace(/\./g, ',')
    : (cel.valor != null ? String(cel.valor).replace('.', ',') : '');
  /* Parcelas: a soma x+y+z guardada na célula abre como lista de
     parcelas editáveis/elimináveis; adicionar um valor não exige
     escrever a fórmula. Ao guardar, a expressão continua a ser a
     soma das parcelas (compatível com Excel/JSON anteriores).
     Expressões que não são soma simples ficam como uma parcela. */
  function dividirParcelas(texto){
    var t = texto.trim();
    if (!t) return [];
    if (/^-?[0-9]+([.,][0-9]+)?(\s*\+\s*-?[0-9]+([.,][0-9]+)?)*$/.test(t))
      return t.split('+').map(function(x){ return x.trim(); }).filter(Boolean);
    return [t];
  }
  var parcelas = dividirParcelas(textoInicial);
  var gerivel = linhaGerivel(bloco, linha);
  var renomeavel = linhaRenomeavel(bloco, linha);
  var comDescricao = blocoComDescricao(bloco) && linha.tipo === 'valor_por_celula';
  var nomeAtual = linha.nome || (comDescricao && cel.descricao ? cel.descricao
    : (linha.tipo === 'valor_por_celula' ? 'Lançamento' : ''));
  abrirEditor(tituloBloco(bloco) + ' · ' + core.MESES_NOME[mes] + ' ' + estado.anoAtivo,
    nomeAtual || 'Linha livre',
    (renomeavel
      ? '<div class="campo"><label for="ed-nome">Nome da linha</label>' +
        '<input id="ed-nome" value="' + esc(linha.nome || '') + '" placeholder="Nomeia esta linha"></div>' : '') +
    '<div class="campo"><label>Parcelas (€)</label>' +
    '<div id="ed-parcelas" class="parcelas"></div>' +
    '<div class="parcela-adicionar">' +
    '<input id="ed-nova-parcela" inputmode="decimal" placeholder="Adicionar valor… ex.: 23,50" aria-label="Nova parcela">' +
    '<button class="btn" id="ed-add-parcela" type="button">+ Adicionar</button></div>' +
    '<div class="resultado-vivo" id="ed-resultado"></div>' +
    '<p class="pequeno suave">Cada compra é uma parcela: adiciona uma a uma, ' +
    'corrige tocando nela, remove com ✕. O total guarda-se como soma.</p></div>' +
    (comDescricao
      ? '<div class="campo"><label for="ed-descricao">O que foi esta despesa? (opcional)</label>' +
        '<input id="ed-descricao" value="' + esc(cel.descricao || '') + '" placeholder="' +
        (blocoId === 'despesas_lara' ? 'ex.: sapatilhas' : 'ex.: jantar, hotel') + '"></div>'
      : '') +
    '<div class="campo"><label for="ed-nota">Nota da rubrica</label>' +
    '<input id="ed-nota" value="' + esc(linha.nota || '') + '"></div>' +
    botoesEditor('<button class="btn" id="ed-limpar">Limpar valor</button>' +
      (gerivel ? '<button class="btn perigo" id="ed-apagar-linha">Apagar linha</button>' : '')),
    function(){
      var pendente = document.getElementById('ed-nova-parcela').value.trim();
      var lista = parcelas.map(function(x){ return x.trim(); }).filter(Boolean);
      if (pendente) lista.push(pendente);
      var valores = lista.map(function(x){ return core.evalExpressao(x); });
      if (valores.some(function(v){ return v == null; })){
        toast('Parcela inválida. Usa números, ex.: 23,50'); return false;
      }
      if (renomeavel){
        var nome = document.getElementById('ed-nome').value.trim();
        linha.nome = nome || null;
        if (linha.tipo === 'livre') linha.rotulo_original = nome || null;
      }
      linha.nota = document.getElementById('ed-nota').value.trim() || null;
      if (!lista.length){ linha.meses[MESES[mes]] = { valor:null, origem:'vazio' }; }
      else {
        var total = core.soma(valores);
        var simples = function(x){ return /^-?[0-9]+([.,][0-9]+)?$/.test(x); };
        var novaCelula = lista.length === 1 && simples(lista[0])
          ? { valor:total, origem:'entrada' }
          : { valor:total, origem:'entrada',
              expressao: lista.map(function(x){
                return simples(x) ? x.replace(/\s+/g, '') : '(' + x.replace(/\s+/g, '') + ')';
              }).join('+') };
        if (comDescricao){
          var descricao = document.getElementById('ed-descricao').value.trim();
          if (descricao) novaCelula.descricao = descricao;
        } else if (cel.descricao) novaCelula.descricao = cel.descricao;
        linha.meses[MESES[mes]] = novaCelula;
      }
      guardar(true); toast('Guardado.');
    },
    function(){
      var caixa = document.getElementById('ed-parcelas');
      var nova = document.getElementById('ed-nova-parcela');
      var res = document.getElementById('ed-resultado');
      function atualizarTotal(){
        var lista = parcelas.map(function(x){ return x.trim(); }).filter(Boolean);
        if (nova.value.trim()) lista.push(nova.value.trim());
        var valores = lista.map(function(x){ return core.evalExpressao(x); });
        if (!lista.length){ res.innerHTML = ''; return; }
        res.innerHTML = valores.some(function(v){ return v == null; })
          ? 'Parcela inválida'
          : 'Total = <b>' + eur(core.soma(valores)) + '</b>' +
            (lista.length > 1 ? ' · ' + lista.length + ' parcelas' : '');
      }
      function desenharParcelas(){
        caixa.innerHTML = parcelas.length
          ? parcelas.map(function(x, i){
              return '<div class="parcela"><span class="parcela-n">' + (i + 1) + '</span>' +
                '<input class="parcela-input" data-parcela="' + i + '" inputmode="decimal" ' +
                'value="' + esc(x) + '" aria-label="Parcela ' + (i + 1) + '">' +
                '<button class="btn-linha perigo" type="button" data-remover-parcela="' + i +
                '" aria-label="Remover parcela ' + (i + 1) + '" title="Remover parcela">✕</button></div>';
            }).join('')
          : '<p class="pequeno suave parcelas-vazio">Sem parcelas — adiciona o primeiro valor abaixo.</p>';
        caixa.querySelectorAll('.parcela-input').forEach(function(input){
          input.addEventListener('input', function(){
            parcelas[+input.dataset.parcela] = input.value; atualizarTotal();
          });
          input.addEventListener('keydown', function(e){
            if (e.key === 'Enter') document.getElementById('editor-guardar').click();
          });
        });
        caixa.querySelectorAll('[data-remover-parcela]').forEach(function(btn){
          btn.addEventListener('click', function(){
            parcelas.splice(+btn.dataset.removerParcela, 1);
            desenharParcelas(); atualizarTotal(); nova.focus();
          });
        });
      }
      function adicionarParcela(){
        var v = nova.value.trim();
        if (!v) return;
        if (core.evalExpressao(v) == null){ toast('Parcela inválida. Usa números, ex.: 23,50'); return; }
        parcelas.push(v); nova.value = '';
        desenharParcelas(); atualizarTotal(); nova.focus();
      }
      document.getElementById('ed-add-parcela').addEventListener('click', adicionarParcela);
      nova.addEventListener('input', atualizarTotal);
      nova.addEventListener('keydown', function(e){
        if (e.key === 'Enter'){ e.preventDefault(); adicionarParcela(); }
      });
      desenharParcelas(); atualizarTotal();
      /* Foco no campo de adicionar: o gesto habitual é somar
         mais uma compra às que já lá estão. */
      setTimeout(function(){ nova.focus(); }, 90);
      var inputDescricao = document.getElementById('ed-descricao');
      if (inputDescricao) inputDescricao.addEventListener('keydown', function(e){
        if (e.key === 'Enter') document.getElementById('editor-guardar').click();
      });
      document.getElementById('ed-limpar').addEventListener('click', function(){
        linha.meses[MESES[mes]] = { valor:null, origem:'vazio' };
        guardar(true); fecharEditor(); render(); toast('Valor limpo.');
      });
      var apagar = document.getElementById('ed-apagar-linha');
      if (apagar) apagar.addEventListener('click', function(){
        if (eliminarLinha(folha, bloco, idxLinha, nomeAtual || 'Linha livre')) fecharEditor();
      });
      ligarBotoesEditor();
    });
}

function campoForm(id, rotulo, valor, tipo, opcoes){
  if (opcoes) return '<div class="campo"><label for="' + id + '">' + rotulo + '</label><select id="' + id + '">' +
    opcoes.map(function(o){ return '<option' + (o === valor ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select></div>';
  return '<div class="campo"><label for="' + id + '">' + rotulo + '</label>' +
    '<input id="' + id + '" type="' + (tipo || 'text') + '" value="' + esc(valor == null ? '' : valor) + '"></div>';
}
function abrirEditorTrabalho(idx){
  var d = dados(), def = d.definicoes;
  var t = idx >= 0 ? d.trabalhos[idx] : { data:new Date().toISOString().slice(0,10), tipo:(def.tipos_trabalho||['Som'])[0],
    entidade:'', local:'', valor:'', fatura:'Sim', estado:'Por Realizar' };
  abrirEditor('Trabalhos', idx >= 0 ? 'Editar trabalho' : 'Novo trabalho',
    campoForm('t-data','Data', t.data, 'date') +
    campoForm('t-tipo','Tipo', t.tipo, null, def.tipos_trabalho || ['Som','Iluminação','Fotografia','Banda','Outro']) +
    campoForm('t-entidade','Entidade', t.entidade) +
    campoForm('t-local','Local', t.local) +
    campoForm('t-valor','Valor (€)', t.valor, 'number') +
    campoForm('t-fatura','Fatura', t.fatura, null, ['Sim','Não']) +
    campoForm('t-estado','Estado', t.estado, null, def.estados_trabalhos || ['Por Realizar','Realizado','Faturado','Pago']) +
    botoesEditor(idx >= 0 ? '<button class="btn perigo" id="t-apagar">Apagar</button>' : ''),
    function(){
      var valor = core.evalExpressao(document.getElementById('t-valor').value);
      if (valor == null){ toast('Valor inválido.'); return false; }
      var novo = { data:document.getElementById('t-data').value, tipo:document.getElementById('t-tipo').value,
        entidade:document.getElementById('t-entidade').value.trim(), local:document.getElementById('t-local').value.trim(),
        valor:valor, fatura:document.getElementById('t-fatura').value, estado:document.getElementById('t-estado').value };
      if (idx >= 0) d.trabalhos[idx] = Object.assign({}, d.trabalhos[idx], novo);
      else d.trabalhos.push(novo);
      guardar(true); toast('Trabalho guardado.');
    },
    function(){
      ligarBotoesEditor();
      var apagar = document.getElementById('t-apagar');
      if (apagar) apagar.addEventListener('click', function(){
        if (!confirm('Apagar este trabalho?')) return;
        d.trabalhos.splice(idx, 1); guardar(true); fecharEditor(); render(); toast('Trabalho apagado.');
      });
    });
}
function abrirEditorFaturacao(idx){
  var d = dados();
  var f = idx >= 0 ? d.dados_faturacao[idx] : { nif:'', entidade:'', morada:'' };
  abrirEditor('Dados de faturação', idx >= 0 ? 'Editar entidade' : 'Nova entidade',
    campoForm('f-nif','NIF', f.nif) + campoForm('f-entidade','Entidade', f.entidade) +
    campoForm('f-morada','Morada', f.morada) +
    botoesEditor(idx >= 0 ? '<button class="btn perigo" id="f-apagar">Apagar</button>' : ''),
    function(){
      var novo = { nif:document.getElementById('f-nif').value.trim() || null,
        entidade:document.getElementById('f-entidade').value.trim(),
        morada:document.getElementById('f-morada').value.trim() || null };
      if (idx >= 0) d.dados_faturacao[idx] = novo; else d.dados_faturacao.push(novo);
      guardar(true); toast('Guardado.');
    },
    function(){
      ligarBotoesEditor();
      var apagar = document.getElementById('f-apagar');
      if (apagar) apagar.addEventListener('click', function(){
        if (!confirm('Apagar esta entidade?')) return;
        d.dados_faturacao.splice(idx, 1); guardar(true); fecharEditor(); render(); toast('Apagado.');
      });
    });
}
function abrirEditorPrevisao(idx){
  var d = dados();
  var p = idx >= 0 ? d.previsao_compras_obras[idx] : { item:'', valor:'', estado:'Previsto', nota:'' };
  abrirEditor('Previsão de compras e obras', idx >= 0 ? 'Editar item' : 'Novo item',
    campoForm('p-item','Item', p.item) + campoForm('p-valor','Valor (€)', p.valor, 'number') +
    campoForm('p-estado','Estado', p.estado, null, ['Previsto','Comprado','Cancelado']) +
    campoForm('p-nota','Nota', p.nota) +
    botoesEditor(idx >= 0 ? '<button class="btn perigo" id="p-apagar">Apagar</button>' : ''),
    function(){
      var valor = core.evalExpressao(document.getElementById('p-valor').value);
      if (valor == null){ toast('Valor inválido.'); return false; }
      var novo = { item:document.getElementById('p-item').value.trim(), valor:valor,
        estado:document.getElementById('p-estado').value, nota:document.getElementById('p-nota').value.trim() || null };
      if (idx >= 0) d.previsao_compras_obras[idx] = Object.assign({}, d.previsao_compras_obras[idx], novo);
      else d.previsao_compras_obras.push(novo);
      guardar(true); toast('Guardado.');
    },
    function(){
      ligarBotoesEditor();
      var apagar = document.getElementById('p-apagar');
      if (apagar) apagar.addEventListener('click', function(){
        if (!confirm('Apagar este item?')) return;
        d.previsao_compras_obras.splice(idx, 1); guardar(true); fecharEditor(); render(); toast('Apagado.');
      });
    });
}

/* ================= Importar / exportar ================= */
function descarregar(nome, conteudo, tipo){
  var blob = new Blob([conteudo], { type: tipo || 'application/json' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nome;
  document.body.appendChild(a); a.click();
  setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 400);
}
function exportarCSV(){
  var d = dados(), linhas = ['folha;bloco;rubrica;mes;valor;expressao;descricao'];
  ['pessoal','casa'].forEach(function(folha){
    d[folha].blocos.forEach(function(bloco){
      bloco.linhas.forEach(function(linha){
        MESES.forEach(function(mes){
          var cel = linha.meses[mes];
          if (cel && cel.origem === 'entrada' && cel.valor != null){
            linhas.push([folha, bloco.titulo, linha.nome || linha.rotulo_original || '', mes,
              String(cel.valor).replace('.', ','), cel.expressao || '',
              (cel.descricao || '').replace(/;/g, ',')].join(';'));
          }
        });
      });
    });
  });
  descarregar('entradas-' + estado.anoAtivo + '.csv', '\ufeff' + linhas.join('\n'), 'text/csv');
  var trab = ['data;tipo;entidade;local;valor;fatura;estado'].concat(d.trabalhos.map(function(t){
    return [t.data, t.tipo, t.entidade, t.local, String(t.valor).replace('.', ','), t.fatura, t.estado].join(';');
  }));
  setTimeout(function(){ descarregar('trabalhos-' + estado.anoAtivo + '.csv', '\ufeff' + trab.join('\n'), 'text/csv'); }, 350);
  toast('CSV exportados: entradas e trabalhos.');
}
function aplicarDadosAno(novos, origem){
  var ano = novos.definicoes && novos.definicoes.ano;
  if (!ano || !novos.pessoal || !novos.casa) throw new Error('Ficheiro sem a estrutura esperada.');
  var tsNovos = timestampDeAnos((function(){ var o = {}; o[ano] = novos; return o; })());
  if (estado.anos[ano] && !confirmarImportacao(tsNovos, origem)){
    toast('Importação cancelada — dados atuais mantidos.'); return false;
  }
  if (estado.anos[ano] && !confirm('Já existem dados de ' + ano + ' neste dispositivo. Substituir pelos de ' + origem + '?'))
    return false;
  estado.anos[ano] = novos; estado.anoAtivo = ano;
  mesSel = mesAtual(); guardar(true);
  render();
  toast('Dados de ' + ano + ' importados de ' + origem + '.');
  return true;
}

/* Posiciona cada tabela rubrica×mês no mês selecionado, para no
   telemóvel não ser preciso arrastar até ao mês atual. Só quando
   a tabela transborda; o mês fica centrado na área à direita da
   coluna fixa da rubrica (em DEZ encosta ao fim, com o TOTAL
   visível). Chamado ao mudar de vista e ao expandir uma secção —
   nunca em re-renders de edição, para não roubar o scroll. */
function posicionarTabelaNoMes(wrap, apenasSeIntocado){
  if (!wrap || wrap.scrollWidth <= wrap.clientWidth + 1) return;
  if (apenasSeIntocado && wrap.scrollLeft > 2) return; /* utilizador já mexeu */
  var sel = wrap.querySelector('thead th.sel');
  if (!sel) return;
  var primeira = wrap.querySelector('thead th:first-child');
  var fixa = primeira ? primeira.getBoundingClientRect().width : 0;
  var rWrap = wrap.getBoundingClientRect(), rSel = sel.getBoundingClientRect();
  var posSel = rSel.left - rWrap.left + wrap.scrollLeft;
  var area = wrap.clientWidth - fixa;
  var alvo = posSel - fixa - Math.max(0, (area - rSel.width) / 2);
  /* Nov/Dez: encosta ao fim para o TOTAL ficar inteiro ao lado. */
  var ultimo = wrap.querySelector('thead th:last-child');
  if (ultimo && sel.nextElementSibling === ultimo)
    alvo = Math.max(alvo, posSel + rSel.width +
      ultimo.getBoundingClientRect().width - wrap.clientWidth);
  var destino = Math.max(0, Math.min(alvo, wrap.scrollWidth - wrap.clientWidth));
  try { wrap.scrollTo({ left: destino, behavior: 'instant' }); }
  catch (e) { wrap.scrollLeft = destino; }
}
function posicionarTabelasNoMes(raiz, apenasSeIntocado){
  (raiz || document).querySelectorAll('.tabela-wrap').forEach(function(w){
    posicionarTabelaNoMes(w, apenasSeIntocado);
  });
}
/* Depois do layout assentar (fontes/animação de entrada): duplo rAF
   e uma segunda passagem tardia só nas tabelas ainda intocadas,
   para secções abaixo da dobra também abrirem no mês atual. */
function agendarPosicionamento(raiz){
  requestAnimationFrame(function(){
    requestAnimationFrame(function(){ posicionarTabelasNoMes(raiz); });
  });
  setTimeout(function(){ posicionarTabelasNoMes(raiz, true); }, 400);
}

/* ================= Render e eventos ================= */
function render(){
  document.body.classList.toggle('sem-dados', !estado);
  if (!estado){
    document.getElementById('subtitulo').textContent = 'Pessoal · Casa · Trabalhos';
    mostrarUltimaAtualizacao();
    mostrarEstadoAuto();
    document.getElementById('app').innerHTML = vistaAbertura();
    ligarEventosVista();
    return;
  }
  var c = calc();
  document.querySelectorAll('#nav button').forEach(function(b){
    b.classList.toggle('ativo', b.dataset.view === vista);
  });
  var selAno = document.getElementById('ano');
  selAno.innerHTML = Object.keys(estado.anos).sort().map(function(a){
    return '<option value="' + a + '"' + (+a === estado.anoAtivo ? ' selected' : '') + '>' + a + '</option>';
  }).join('');
  document.getElementById('subtitulo').textContent =
    'Pessoal · Casa · Trabalhos — ' + estado.anoAtivo;
  mostrarUltimaAtualizacao();
  mostrarEstadoAuto();
  var app = document.getElementById('app');
  if (vista === 'inicio') app.innerHTML = vistaInicio(c);
  else if (vista === 'pessoal') app.innerHTML = vistaFolha('pessoal', c);
  else if (vista === 'casa') app.innerHTML = vistaFolha('casa', c);
  else if (vista === 'trabalhos') app.innerHTML = vistaTrabalhos(c);
  else if (vista === 'paineis') app.innerHTML = vistaPaineis(c);
  else if (vista === 'definicoes') app.innerHTML = vistaDefinicoes(c);
  ligarEventosVista();
  var chavePosicao = vista + '|' + mesSel + '|' + estado.anoAtivo;
  if (chavePosicao !== chavePosicaoAnterior){
    chavePosicaoAnterior = chavePosicao;
    agendarPosicionamento(app);
  }
  if (destaque){
    var el = document.getElementById('linha-' + destaque.folha + '-' + destaque.bloco + '-' + destaque.linha);
    if (el) el.scrollIntoView({ block:'center', behavior:'smooth' });
    var d = destaque; setTimeout(function(){ if (destaque === d){ destaque = null; } }, 2600);
  }
}
function ligarEventosVista(){
  var btnAbrirJson = document.getElementById('btn-abrir-json');
  if (btnAbrirJson) btnAbrirJson.addEventListener('click', abrirFicheiroJson);
  var btnRetomarFicheiro = document.getElementById('btn-retomar-ficheiro');
  if (btnRetomarFicheiro) btnRetomarFicheiro.addEventListener('click', retomarAutoExport);
  var btnRecuperar = document.getElementById('btn-recuperar-legado');
  if (btnRecuperar) btnRecuperar.addEventListener('click', recuperarLegado);
  document.querySelectorAll('[data-mes]').forEach(function(el){
    el.addEventListener('click', function(){ mesSel = +el.dataset.mes; render(); });
  });
  /* Só o cabeçalho alterna a secção. O seletor tem de ser
     .bloco-cabeca: as células editáveis e os botões ✎/✕ também
     têm data-bloco, e com '[data-bloco]' cada clique numa célula
     fechava a secção — era esse o bug do colapso ao editar. */
  document.querySelectorAll('.bloco-cabeca[data-bloco]').forEach(function(el){
    el.addEventListener('click', function(){
      var aberto = !blocosAbertos[chaveBloco(el.dataset.folha, el.dataset.bloco)];
      definirBlocoAberto(el.dataset.folha, el.dataset.bloco, aberto);
      el.closest('.bloco').classList.toggle('fechado', !aberto);
      el.setAttribute('aria-expanded', aberto);
      if (aberto) agendarPosicionamento(el.closest('.bloco')); /* abre já no mês atual */
    });
  });
  document.querySelectorAll('td.celula').forEach(function(el){
    el.addEventListener('click', function(){
      abrirEditorCelula(el.dataset.folha, el.dataset.bloco, +el.dataset.linha, +el.dataset.mes);
    });
  });
  document.querySelectorAll('[data-eliminar-linha]').forEach(function(el){
    el.addEventListener('click', function(e){
      e.stopPropagation();
      var bloco = core.blocoPorId(dados()[el.dataset.folha], el.dataset.bloco);
      eliminarLinha(el.dataset.folha, bloco, +el.dataset.eliminarLinha, el.dataset.nome);
    });
  });
  document.querySelectorAll('[data-renomear-linha]').forEach(function(el){
    el.addEventListener('click', function(e){
      e.stopPropagation();
      var bloco = core.blocoPorId(dados()[el.dataset.folha], el.dataset.bloco);
      var linha = bloco.linhas[+el.dataset.renomearLinha];
      if (!linha || !linhaRenomeavel(bloco, linha)) return;
      var celula = el.closest('td');
      var span = celula.querySelector('.nome-linha');
      var acoes = celula.querySelector('.acoes-linha');
      var input = document.createElement('input');
      input.className = 'input-nome-linha';
      input.value = linha.nome || '';
      input.placeholder = 'Nome da linha';
      input.setAttribute('aria-label', 'Nome da linha');
      span.replaceWith(input);
      if (acoes) acoes.hidden = true;
      input.focus(); input.select();
      var terminado = false;
      function terminar(guardarNome){
        if (terminado) return; terminado = true;
        if (guardarNome){
          var nome = input.value.trim() || null;
          if (nome !== (linha.nome || null)){
            linha.nome = nome;
            if (linha.tipo === 'livre') linha.rotulo_original = nome;
            guardar(true);
            toast(nome ? 'Linha renomeada para "' + nome + '".' : 'Nome da linha limpo.');
          }
        }
        render();
      }
      input.addEventListener('keydown', function(ev){
        if (ev.key === 'Enter'){ ev.preventDefault(); terminar(true); }
        else if (ev.key === 'Escape'){ ev.preventDefault(); terminar(false); }
        ev.stopPropagation();
      });
      input.addEventListener('blur', function(){ terminar(true); });
      input.addEventListener('click', function(ev){ ev.stopPropagation(); });
    });
  });
  document.querySelectorAll('[data-adicionar-linha]').forEach(function(el){
    el.addEventListener('click', function(){
      var bloco = core.blocoPorId(dados()[el.dataset.folha], el.dataset.adicionarLinha);
      var umValor = el.dataset.tipoLinha
        ? el.dataset.tipoLinha === 'valor_por_celula'
        : ['despesas_lara','restauracao','automovel'].indexOf(bloco.id) >= 0;
      var nova = { nome:null, rotulo_original:null, personalizada:true,
        tipo: umValor ? 'valor_por_celula' : 'livre', nota:null, meses:{}, total_ano:{ valor:null, origem:'vazio' } };
      MESES.forEach(function(m){ nova.meses[m] = { valor:null, origem:'vazio' }; });
      /* data-antes-de: subsecção (antes do seu subtotal); sem ele,
         antes do primeiro total do bloco. */
      var idxTotal = el.dataset.antesDe != null ? +el.dataset.antesDe
        : bloco.linhas.findIndex(function(l){ return l.tipo === 'total'; });
      if (idxTotal < 0 || idxTotal > bloco.linhas.length) bloco.linhas.push(nova);
      else bloco.linhas.splice(idxTotal, 0, nova);
      definirBlocoAberto(el.dataset.folha, bloco.id, true); guardar(true); render();
      toast(umValor ? 'Lançamento adicionado — ✕ elimina.'
                    : 'Linha livre adicionada — ✎ renomeia, ✕ elimina.');
    });
  });
  var btnTrabalho = document.getElementById('btn-novo-trabalho');
  if (btnTrabalho) btnTrabalho.addEventListener('click', function(){ abrirEditorTrabalho(-1); });
  document.querySelectorAll('[data-trabalho]').forEach(function(el){
    el.addEventListener('click', function(e){
      if (e.target.closest('[data-estado]')) return;
      abrirEditorTrabalho(+el.dataset.trabalho);
    });
  });
  document.querySelectorAll('[data-estado]').forEach(function(el){
    el.addEventListener('click', function(e){
      e.stopPropagation();
      var estados = dados().definicoes.estados_trabalhos || ['Por Realizar','Realizado','Faturado','Pago'];
      var t = dados().trabalhos[+el.dataset.estado];
      t.estado = estados[(estados.indexOf(t.estado) + 1) % estados.length];
      guardar(true); render(); toast('Estado: ' + t.estado);
    });
  });
  var btnFat = document.getElementById('btn-nova-faturacao');
  if (btnFat) btnFat.addEventListener('click', function(){ abrirEditorFaturacao(-1); });
  document.querySelectorAll('[data-faturacao]').forEach(function(el){
    el.addEventListener('click', function(){ abrirEditorFaturacao(+el.dataset.faturacao); });
  });
  var btnPrev = document.getElementById('btn-nova-previsao');
  if (btnPrev) btnPrev.addEventListener('click', function(){ abrirEditorPrevisao(-1); });
  document.querySelectorAll('[data-previsao]').forEach(function(el){
    el.addEventListener('click', function(){ abrirEditorPrevisao(+el.dataset.previsao); });
  });
  ligarDefinicoes();
}
function ligarDefinicoes(){
  var btnGuardar = document.getElementById('btn-guardar-definicoes');
  if (!btnGuardar) return;
  btnGuardar.addEventListener('click', function(){
    var def = dados().definicoes;
    ['saldo_inicial_pessoal','objetivo_saldo_fim_ano_pessoal','saldo_inicial_conjunta'].forEach(function(id){
      var v = core.evalExpressao(document.getElementById('def-' + id).value);
      if (v != null) def[id] = v;
    });
    def.nome_1 = document.getElementById('def-nome_1').value.trim() || def.nome_1;
    def.nome_2 = document.getElementById('def-nome_2').value.trim() || def.nome_2;
    var pctv = core.evalExpressao(document.getElementById('def-percentagem').value);
    if (pctv != null) def.percentagem_minha_parte_lara = pctv / 100;
    guardar(true); render(); toast('Definições guardadas.');
  });
  mostrarEstadoAuto();
  var btnAutoAtivar = document.getElementById('btn-auto-ativar');
  if (btnAutoAtivar) btnAutoAtivar.addEventListener('click', ativarAutoExport);
  var btnAutoRetomar = document.getElementById('btn-auto-retomar');
  if (btnAutoRetomar) btnAutoRetomar.addEventListener('click', retomarAutoExport);
  var btnAutoDesativar = document.getElementById('btn-auto-desativar');
  if (btnAutoDesativar) btnAutoDesativar.addEventListener('click', desativarAutoExport);
  var btnAutoImportar = document.getElementById('btn-auto-importar');
  if (btnAutoImportar) btnAutoImportar.addEventListener('click', function(){ resolverConflito(true); });
  var btnAutoSobrescrever = document.getElementById('btn-auto-sobrescrever');
  if (btnAutoSobrescrever) btnAutoSobrescrever.addEventListener('click', function(){ resolverConflito(false); });
  document.getElementById('btn-importar-excel').addEventListener('click', function(){
    document.getElementById('ficheiro-excel').click();
  });
  document.getElementById('btn-importar-json').addEventListener('click', function(){
    document.getElementById('ficheiro-json').click();
  });
  document.getElementById('btn-exportar-ano').addEventListener('click', function(){
    var nome = nomeExportDatado('orcamento-' + estado.anoAtivo);
    descarregar(nome, JSON.stringify(dados(), null, 2));
    registarBackup(nome);
    toast('JSON do ano exportado (' + nome + '). Guarda-o na pasta do Drive.');
  });
  document.getElementById('btn-exportar-backup').addEventListener('click', function(){
    var nome = nomeExportDatado('controlo-despesas-backup');
    descarregar(nome, JSON.stringify(estado, null, 2));
    registarBackup(nome);
    alteracoesPorGuardar = false;
    mostrarEstadoAuto();
    toast('Cópia de segurança exportada (' + nome + '). Guarda-a na pasta do Drive — ' +
          'a data no nome diz-te sempre qual é a mais recente.');
  });
  document.getElementById('btn-exportar-csv').addEventListener('click', exportarCSV);
  document.getElementById('btn-novo-ano').addEventListener('click', function(){
    var anos = Object.keys(estado.anos).map(Number);
    var novoAno = Math.max.apply(null, anos) + 1;
    if (!confirm('Criar ' + novoAno + ' a partir da estrutura de ' + estado.anoAtivo +
                 ', com saldos iniciais iguais aos saldos finais atuais?')) return;
    var c = calc();
    var novo = JSON.parse(JSON.stringify(dados()));
    novo.definicoes.ano = novoAno;
    novo.definicoes.saldo_inicial_pessoal = c.pessoal.saldoFimAno;
    novo.definicoes.saldo_inicial_conjunta = c.casa.saldoFimAno;
    ['pessoal','casa'].forEach(function(folha){
      novo[folha].blocos.forEach(function(bloco){
        bloco.linhas.forEach(function(linha){
          MESES.forEach(function(m){ linha.meses[m] = { valor:null, origem:'vazio' }; });
          linha.total_ano = { valor:null, origem:'vazio' };
        });
      });
    });
    novo.trabalhos = [];
    novo.previsao_compras_obras = novo.previsao_compras_obras.filter(function(p){ return p.estado === 'Previsto'; });
    estado.anos[novoAno] = novo; estado.anoAtivo = novoAno; mesSel = 0;
    guardar(true); render(); toast('Ano ' + novoAno + ' criado.');
  });
}

/* pesquisa de rubricas */
function ligarPesquisa(){
  var input = document.getElementById('pesquisa');
  var caixa = document.getElementById('pesquisa-resultados');
  input.addEventListener('input', function(){
    var q = input.value.trim().toLowerCase();
    if (!estado || q.length < 2){ caixa.hidden = true; return; }
    var resultados = [];
    ['pessoal','casa'].forEach(function(folha){
      dados()[folha].blocos.forEach(function(bloco){
        bloco.linhas.forEach(function(linha, li){
          var nome = linha.nome || linha.rotulo_original;
          if (nome && nome.toLowerCase().indexOf(q) >= 0 && linha.tipo !== 'titulo')
            resultados.push({ folha:folha, bloco:bloco, linha:li, nome:nome });
        });
      });
    });
    caixa.innerHTML = resultados.length
      ? resultados.slice(0, 12).map(function(r, i){
          return '<button data-resultado="' + i + '">' + esc(r.nome) + '<small>' +
            (r.folha === 'pessoal' ? 'Pessoal' : 'Casa') + ' · ' + esc(tituloBloco(r.bloco)) + '</small></button>';
        }).join('')
      : '<p class="pequeno suave" style="padding:10px 12px">Sem resultados.</p>';
    caixa.hidden = false;
    caixa.querySelectorAll('[data-resultado]').forEach(function(el){
      el.addEventListener('click', function(){
        var r = resultados[+el.dataset.resultado];
        vista = r.folha;
        destaque = { folha:r.folha, bloco:r.bloco.id, linha:r.linha };
        definirBlocoAberto(r.folha, r.bloco.id, true);
        caixa.hidden = true; input.value = '';
        render();
      });
    });
  });
  document.addEventListener('click', function(e){
    if (!e.target.closest('.pesquisa')) caixa.hidden = true;
  });
}

/* ---------- ecrã inteiro (fullscreen) ---------- */
function ligarFullscreen(){
  var btn = document.getElementById('btn-fullscreen');
  if (!btn) return;
  var raiz = document.documentElement;
  var pedir = raiz.requestFullscreen || raiz.webkitRequestFullscreen;
  var sair = document.exitFullscreen || document.webkitExitFullscreen;
  var permitido = document.fullscreenEnabled;
  if (permitido === undefined) permitido = document.webkitFullscreenEnabled;
  /* Sem API (ex.: Safari no iPhone) ou fullscreen proibido: esconde o botão. */
  if (!pedir || !sair || permitido === false){ btn.hidden = true; return; }
  function emFullscreen(){
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }
  function atualizar(){
    var ativo = emFullscreen();
    btn.textContent = ativo ? '✕' : '⛶';
    btn.title = ativo ? 'Sair do ecrã inteiro' : 'Ecrã inteiro';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-pressed', ativo ? 'true' : 'false');
  }
  btn.addEventListener('click', function(){
    try {
      var resultado = emFullscreen() ? sair.call(document) : pedir.call(raiz);
      if (resultado && resultado.catch) resultado.catch(function(){
        toast('O browser não permitiu o ecrã inteiro.');
      });
    } catch(err){ toast('O browser não permitiu o ecrã inteiro.'); }
  });
  document.addEventListener('fullscreenchange', atualizar);
  document.addEventListener('webkitfullscreenchange', atualizar);
  atualizar();
}

function iniciar(){
  ligarFullscreen();
  document.querySelectorAll('#nav button').forEach(function(b){
    b.addEventListener('click', function(){
      if (!estado) return;
      vista = b.dataset.view; render(); window.scrollTo({top:0});
    });
  });
  document.getElementById('btn-definicoes').addEventListener('click', function(){
    if (!estado) return;
    vista = 'definicoes'; render(); window.scrollTo({top:0});
  });
  document.getElementById('ano').addEventListener('change', function(e){
    if (!estado) return;
    estado.anoAtivo = +e.target.value; mesSel = mesAtual(); guardar(); render();
  });
  document.getElementById('editor-fechar').addEventListener('click', fecharEditor);
  document.getElementById('editor-fundo').addEventListener('click', function(e){
    if (e.target === this) fecharEditor();
  });
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape') fecharEditor(); });
  document.getElementById('ficheiro-excel').addEventListener('change', async function(e){
    var ficheiro = e.target.files[0]; e.target.value = '';
    if (!ficheiro) return;
    if (!estado){ toast('Carrega primeiro o ficheiro JSON.'); return; }
    try {
      toast('A importar o Excel…');
      var buffer = await ficheiro.arrayBuffer();
      var novos = await window.CDXlsx.importarExcel(buffer, ficheiro.name, dados(), core);
      aplicarDadosAno(novos, ficheiro.name);
    } catch(err){ toast('Importação falhou: ' + err.message); }
  });
  document.getElementById('ficheiro-json').addEventListener('change', async function(e){
    var ficheiro = e.target.files[0]; e.target.value = '';
    if (!ficheiro) return;
    try {
      var json = JSON.parse(await ficheiro.text());
      if (!estado){
        /* Ecrã de abertura: este ficheiro passa a ser a fonte. */
        carregarEstado(normalizarPayload(json), ficheiro.name, false);
        toast('Dados carregados de ' + ficheiro.name + '.' +
          (autoSuportado()
            ? ' Ativa o guardado automático em ⚙ para escrever neste ficheiro.'
            : ' No fim da sessão, exporta o JSON em ⚙.'));
        return;
      }
      if (json.anos && json.anoAtivo){
        if (!confirmarImportacao(timestampPayload(json, ficheiro.lastModified), ficheiro.name)){
          toast('Importação cancelada — dados atuais mantidos.'); return;
        }
        if (!confirm('Importar backup completo? Substitui todos os anos carregados.')) return;
        var novoEstado = normalizarPayload(json);
        Object.keys(novoEstado.anos).forEach(function(a){
          var d = novoEstado.anos[a];
          if (!(d.meta && d.meta.ultima_atualizacao)) registarAtualizacao(d);
        });
        /* Com guardado automático ativo, o importado tem de ser
           escrito no ficheiro fonte; sem ele, a fonte passa a ser
           o ficheiro acabado de importar. */
        var porGuardar = auto.estado === 'ativo';
        carregarEstado(novoEstado, ficheiro.name, porGuardar);
        if (porGuardar) agendarAutoExport();
        toast('Backup importado.');
      } else aplicarDadosAno(json, ficheiro.name);
    } catch(err){
      if (!estado) erroAbertura('Não foi possível carregar ' + ficheiro.name + ': ' + err.message);
      else toast('Importação falhou: ' + err.message);
    }
  });
  document.getElementById('estado-autoexport').addEventListener('click', function(){
    if (auto.estado === 'permissao') retomarAutoExport();
    else if (estado) { vista = 'definicoes'; render(); window.scrollTo({top:0}); }
  });
  /* Sem guardado automático a escrever no JSON, fechar com
     alterações por guardar perdia-as: o browser avisa. */
  window.addEventListener('beforeunload', function(e){
    if (estado && (alteracoesPorGuardar || auto.pendente) && auto.estado !== 'ativo'){
      e.preventDefault();
      e.returnValue = '';
    } else if (estado && auto.pendente){
      e.preventDefault();
      e.returnValue = '';
    }
  });
  document.addEventListener('visibilitychange', function(){
    if (document.visibilityState === 'hidden' && auto.pendente && auto.estado === 'ativo'){
      clearTimeout(auto.timer);
      auto.fila = auto.fila.then(function(){ return escreverAuto(false); });
    }
  });
  ligarPesquisa();
  /* Chrome/Edge pode retomar o JSON guardado; até se saber, o
     ecrã de abertura mostra «a verificar». Nos outros browsers
     pede logo o ficheiro. */
  abertura.fase = autoSuportado() ? 'a-verificar' : 'aguardar';
  render();
  restaurarAutoExport();
  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0){
    var tinhaControlador = !!navigator.serviceWorker.controller;
    var aRecarregar = false;
    navigator.serviceWorker.addEventListener('controllerchange', function(){
      /* Versão nova assumiu: recarregar uma vez para não ficar
         a correr código antigo em cache. */
      if (tinhaControlador && !aRecarregar){ aRecarregar = true; location.reload(); }
    });
    navigator.serviceWorker.register('sw.js').then(function(reg){
      reg.update().catch(function(){});
    }).catch(function(){ /* offline via ficheiro continua a funcionar */ });
  }
}
document.addEventListener('DOMContentLoaded', iniciar);
})();
