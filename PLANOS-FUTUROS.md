# Planos futuros do RodaSom

**Status:** concluído em 17/12/2026.

## Visualizadores reativos ao áudio

- A Explosão sonora usa o renderizador WebGL compartilhado, com puxão contínuo para o núcleo e expansão nas batidas.
- As configurações têm controles independentes para Alchemy, Spectrum e Explosão. Os valores são limitados, salvos no histórico e reaplicados ao iniciar.
- Os controles de sensibilidade aparecem somente no modo de tema manual e exibem o ajuste correspondente ao visualizador selecionado.
- A Explosão sonora usa trilhas mais curtas, contorno radial fino com mais recortes e núcleo menos intenso para preservar os desenhos em vez de formar uma massa luminosa.
- O servidor trata o fechamento de conexão do navegador como desconexão normal, sem imprimir traceback no terminal.
- O movimento reduzido diminui a taxa de quadros; o canvas limita a resolução para telas menores.

## Empacotamento e manutenção

- O histórico mantém os 200 registros mais recentes. Na inspeção tinha 61.625 bytes; não precisa de rotação.
- O projeto está organizado com código em `src/`, estáticos em `static/`, scripts em `scripts/`, wheels em `wheelhouse-win-amd64-py313/` e fila em `data/runtime/`. Os comandos e caminhos antigos continuam funcionando pelos lançadores na raiz.
- `scripts/empacotar-portable.ps1` monta `dist/RodaSom-portable.zip` para Windows 64-bit, com Python portátil 3.13, Deno, dependências, wheelhouse, configuração e fila. O pacote não altera o PATH global. `-AtualizarDependencias` baixa versões novas das bibliotecas.
- Deno atende ao runtime JavaScript do `yt-dlp`; a interface do RodaSom continua executando no navegador.

## Verificação

- `node --check`, compilação dos arquivos Python e validação sintática do empacotador passaram.
- O pacote foi extraído e verificado: o Python e as bibliotecas carregaram, o wheelhouse resolveu as dependências com `--no-index`, e o servidor abriu `/` e `/conectar`.
- A sensibilidade foi salva pela API e reapareceu após reiniciar o servidor. Foram capturadas as telas em 1440×900 e 390×844.

**Limite:** a captura de áudio em loopback não foi exercitada nesta sessão; depende do dispositivo de saída de áudio do computador.

## Ajuste após o teste no Windows

- O iniciador deixou de elevar todo o servidor como administrador. Se o Windows não liberar a leitura da senha Wi-Fi salva, a senha pode ser informada no terminal; isso evita que o cancelamento do UAC impeça o RodaSom de iniciar.
- O pacote portátil foi atualizado com esse ajuste.
