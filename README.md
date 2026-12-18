# Controlo de Despesas — pacote PWA (só código)

Pacote preparado para alojamento https (ex.: GitHub Pages) e
instalação como app no Chrome/Edge.

**Sem dados embutidos**: o pacote é só código. A app abre sempre
limpa e pede o ficheiro JSON atual (ex.:
`controlo-despesas.json` na pasta do Google Drive), que é a
fonte de verdade. Quem abrir o endereço público vê apenas o
ecrã «Carregar os teus dados»; os valores nunca saem do teu
browser/Drive. Não publiques o JSON — esse fica no teu Drive.

## Instalar

1. Publica esta pasta por https (GitHub Pages: repositório com
   estes ficheiros na raiz, Settings → Pages).
2. Abre o endereço no Chrome/Edge → menu ⋮ → «Instalar
   Controlo de Despesas» (ou ícone de instalação na barra).
3. Na abertura, escolhe o teu JSON. No Chrome/Edge ele fica
   ligado ao guardado automático: cada alteração escreve no
   ficheiro e, nas próximas aberturas com permissão, a app
   retoma-o sem pedir outra vez; sem permissão, um clique em
   «Continuar com …» resolve.
4. Em Firefox/Zen/Safari, a app pede o JSON em cada abertura;
   no fim da sessão exporta o backup completo (⚙) para a pasta
   do Drive, substituindo o anterior.

O código é o mesmo da versão standalone; a única diferença é
este README.

## Novidades desta versão

Parcelas no editor de célula (adicionar/corrigir/remover valores
um a um, total ao vivo, expressão guardada como soma), conta
conjunta com símbolo de casa e mini-gráfico entradas vs
despesas, rendimentos vs despesas em barras agrupadas (sem
6M/1A) e gauge do objetivo integrado no cartão-carteira.
Balanços mensais com cor semântica nos Painéis: negativo em
terracota, positivo forte em verde (≥20% dos rendimentos/
entradas do mês e ≥50 €), positivo fraco neutro.
Acabamentos visuais: faixa preta do Por receber a fechar o
cartão, cartão refeição compacto (saldo, ticks, média de
 gasto e dias estimados), e
gráfico Rendimentos vs despesas responsivo sem cortar meses.
- Tabelas no telemóvel: abrem já posicionadas no mês
  selecionado/atual; coluna da rubrica fixa à esquerda com
  fundo opaco (valores passam por baixo).
