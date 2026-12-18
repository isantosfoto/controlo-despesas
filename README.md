# Controlo de Despesas — app standalone

Versão independente do ambiente Muse, construída a partir do
protótipo validado (design bento claro). **O ficheiro JSON é a
fonte de verdade**: a app abre sempre limpa, sem dados embutidos
nem estado local como fonte, e pede o JSON atual.

## Como usar

1. Descompacta o zip para uma pasta (ex.: na pasta
   `Controlo de Despesas` do Google Drive, para teres a app nos
   3 PCs).
2. Abre `index.html` no browser. Surge o ecrã «Carregar os teus
   dados»: escolhe o JSON atual (ex.: `controlo-despesas.json`
   na pasta do Google Drive). Só depois de carregado é que os
   dados aparecem. Funciona offline e sem contas.
   - **Chrome/Edge**: se o guardado automático já estiver ligado
     a esse ficheiro e houver permissão, a app retoma-o sem
     pedir outra vez; sem permissão, um clique em «Continuar
     com …» resolve. Ao abrir um JSON pelo seletor da app, ele
     fica logo ligado ao guardado automático.
   - **Firefox/Zen/Safari**: pede o JSON em cada abertura; no
     fim da sessão exporta o backup completo (⚙) para a pasta
     do Drive, substituindo o anterior. Se fechares com
     alterações por exportar, o browser avisa.
   - Se ainda não tiveres JSON e houver dados da versão
     anterior neste browser, o ecrã de abertura oferece
     recuperá-los uma vez, para os passares para o JSON.
3. No telemóvel, abre o mesmo `index.html` (ex.: a partir da pasta
   do Drive) ou serve a pasta por https e instala como PWA
   (manifest + service worker incluídos). O fluxo é o mesmo:
   pede o JSON ao abrir.
4. Botão ⛶ no cabeçalho: um clique entra em ecrã inteiro, outro
   sai (Esc também sai). Os browsers não permitem forçar
   fullscreen ao abrir, sem um clique. Onde a API não existe
   (ex.: Safari no iPhone), o botão fica escondido.
5. As secções de Pessoal/Casa expandem/colapsam ao clicar no
   cabeçalho da secção, e esse estado fica guardado no
   dispositivo (localStorage, chave própria fora dos dados
   financeiros): não é reposto por editar valores, navegar
   entre vistas nem recarregar a página.

## Dados e sincronização

- **Guardado automático (Chrome/Edge)**: Definições (⚙) →
  «Ativar guardado automático em ficheiro…» e escolhe uma vez o
  ficheiro JSON (sugestão: `controlo-despesas.json` na pasta do
  Google Drive). A partir daí, cada alteração escreve
  automaticamente nesse ficheiro (todos os anos), sem export
  manual. O estado aparece no cabeçalho («A guardar
  automaticamente em … · última gravação …»). Ao reabrir, se o
  browser pedir permissão outra vez, um clique no estado ou em
  «Retomar» resolve. Se o ficheiro tiver dados mais recentes
  (ex.: editados noutro PC), a app avisa e não sobrescreve:
  importas o ficheiro ou sobrescreves, tu decides.
  Firefox/Zen e Safari não suportam esta API: nesses browsers
  usa o export manual abaixo, ou abre a app no Chrome/Edge.
- **Importar Excel**: Definições (⚙) → Importar Excel lê o
  `Orcamento_AAAA.xlsx` diretamente no browser, preservando as
  somas tipo `=12,5+30` como expressões editáveis. Substitui os
  dados desse ano, com confirmação. Nunca escreve no Excel.
- **Passar entre aparelhos (manual)**: Exportar backup completo
  (⚙) grava `controlo-despesas.json`; guarda-o na pasta do
  Drive substituindo o anterior. No outro aparelho, a app
  pede esse ficheiro ao abrir. Também aceita o JSON de um só
  ano (`orcamento-AAAA.json`).
- **CSV**: exporta entradas e trabalhos.
- O formato de dados é o mesmo do pacote (`dados-AAAA.json`),
  por isso nada se perde na versão final com o Claude.

## Linhas livres

Nas vistas Pessoal/Casa, as linhas livres têm **✎**
(renomear inline: Enter guarda, Esc cancela) e **✕**
(eliminar; pede confirmação só se a linha tiver valores).
Inclui as linhas em branco vindas do Excel. Rubricas, totais
e linhas calculadas continuam bloqueados.

Os lançamentos um-valor-por-célula (Combustível e Portagens no
Automóvel, Despesas Lara, Restauração) não têm rubrica à
esquerda nem se renomeiam: são só valores, com **✕** para
eliminar. No Automóvel, cada subsecção (Combustível,
Portagens, Manutenção e outros) tem o seu sub-cabeçalho com
botão **+ Linha** próprio; só em Manutenção e outros se
escreve o tipo de despesa nas linhas livres.

Nas **Despesas Lara** e na **Restauração e Alojamento** não há
coluna de rubrica (só uma coluna estreita com o **✕** discreto;
o rótulo dos totais surge por baixo do valor na coluna TOTAL).
Cada lançamento pode ter uma descrição curta do que foi a
despesa (ex.: «sapatilhas»): ao tocar numa célula, o editor tem
o campo opcional «O que foi esta despesa?». A descrição fica
guardada com a entrada, aparece em texto pequeno por baixo do
valor na própria célula (truncada se longa, texto completo no
tooltip; a linha de descrição é sempre reservada para a altura
das linhas ser uniforme), é editável ao reabrir a célula e vai
no JSON/CSV exportados. Limpar o valor limpa também a
descrição.

## Regras preservadas do Excel

Rubrica × mês, escrever só o valor (somas aceites), linhas livres
nomeáveis, blocos um-valor-por-célula, minha parte da Lara por
percentagem, contribuição Pessoal→Casa automática sem dupla
contagem, cartão refeição encadeado fora do saldo, acertos com a
Filipa fora do saldo, custo real da casa com cartão refeição,
trabalhos Previsto/Recebido/Por receber (pago não lança sozinho
nos rendimentos), previsões, painéis e definições. Totais nunca
gravados: sempre calculados das entradas.

## Ficheiros

`index.html`, `styles.css`, `app.js` (interface), `core.js`
(motor de cálculo), `xlsx-import.js` (importador Excel),
`manifest.webmanifest`, `sw.js`, `icons/`. Sem dados embutidos:
o JSON do Ivan vive fora do pacote, na pasta do Drive.

## Novidades desta versão

- **Parcelas no editor de célula**: uma soma guardada
  (`6,05+6,69+…`) abre como lista de parcelas — adiciona valores
  um a um, corrige ou remove cada parcela (✕), total ao vivo.
  Ao guardar, a expressão continua a ser a soma das parcelas.
- **Conta conjunta** com símbolo de casa e mini-gráfico de
  entradas vs despesas por mês.
- **Rendimentos vs despesas** em barras agrupadas por mês
  (sem alternância 6M/1A), mês selecionável.
- **Gauge do objetivo** integrado no cartão-carteira do saldo
  pessoal; sem cartão separado. A cor do arco e do valor reage
  à proximidade do objetivo (terracota longe, âmbar a meio,
  lima perto, verde ao atingir/ultrapassar).
- **Início reorganizado**: rendimentos vs despesas mais
  estreito, com o cartão refeição ao lado; evolução do saldo
  encurtada, com um bloco **Métricas do ano** ao lado (balanço
  médio mensal, taxa de poupança, previsões por comprar e a
  parte do Ivan nas contribuições da casa).
- **Balanços com cor semântica** nos Painéis (Pessoal e Casa):
  mês negativo em terracota, positivo forte em verde (pelo
  menos 20% dos rendimentos/entradas do mês e 50 €), positivo
  fraco neutro. O mesmo critério no balanço do mês do Início,
  nas métricas do ano e no cabeçalho do Painel Pessoal; saldos
  acumulados só assinalam o negativo.
- **Acabamentos visuais do Início**: a faixa preta do cartão
  Por receber fecha o fundo do cartão (sem sobra branca quando
  a grelha o estica); o cartão refeição ficou compacto (saldo,
  ticks, texto do mês, média mensal de gasto e dias estimados
  de saldo — sem mini-gráfico nem carregado/gasto, para não
  esticar os blocos laterais); o gráfico Rendimentos vs despesas
  encolhe sem cortar meses ao estreitar a janela (barras e
  etiquetas responsivas, sem overflow).
- **Métricas sem overflow**: rótulo e valor das métricas
  (cartão refeição, métricas do ano, legenda do orçamento)
  ficam dentro do cartão em qualquer largura — o valor encolhe,
  quebra ou desce de linha.
- **QA visual em browser real (18/12)**: navegação fixa no fundo
  do ecrã no telemóvel (o blur do cabeçalho prendia-a no topo,
  tapando pesquisa/ano/⚙); avisos (toast) já não viram um oval
  gigante com texto longo em ecrã estreito; sem overflow da
  página até ~320px de largura.
- **Tabelas no telemóvel**: ao abrir Pessoal/Casa/Painéis (e ao
  expandir uma secção), cada tabela rubrica×mês abre já
  posicionada no mês selecionado/atual, sem arrastar; a coluna
  da rubrica fica fixa à esquerda com fundo opaco e sombra, e
  os valores dos meses anteriores passam por baixo dela.
