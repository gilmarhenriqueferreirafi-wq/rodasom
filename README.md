# RodaSom — fila de música ao vivo

**Status: concluído.**

Servidor local para controlar uma fila de músicas do YouTube em tempo real. Pessoas conectadas à mesma rede Wi-Fi podem adicionar músicas pelo celular, enquanto o computador controla a reprodução.

## O que instalar

No Windows, execute `iniciar-fila.cmd`. O assistente verifica se o Python existe e oferece instalar pelo `winget` caso esteja ausente. Antes de instalar qualquer coisa, verifica se o `pip` e cada dependência precisam de atualização. O RodaSom abre em um único terminal; `Ctrl+C` salva a fila e encerra o servidor.

Todas essas etapas são perguntadas com `(y,n)`. Responder `y` é obrigatório para a função correspondente funcionar:

- Python: obrigatório para executar o servidor.
- pip: obrigatório para instalar as dependências.
- Dependências: obrigatórias para pesquisa no YouTube e geração dos QR codes.
- Firewall: obrigatório para acessar pelo celular na rede Wi-Fi; pode ser recusado se for usar somente o PC.

## Executar manualmente

```powershell
cd C:\Users\gilma\projetos\fila-ao-vivo
py -m pip install --upgrade pip
py -m pip install --upgrade -r requirements.txt
py app.py
```

Os celulares precisam estar na mesma rede Wi-Fi do computador. O painel exibe QR codes para entrar nessa rede e abrir o controle remoto. O QR do Wi-Fi usa os dados da rede atual salvos no Windows; se a senha não puder ser lida, o painel informa isso.

## Endereços

- `http://localhost:8080/`: painel principal para reproduzir e administrar a fila.
- `http://localhost:8080/conectar`: atalho para abrir o controle remoto.
- `http://localhost:8080/remote`: controle remoto para celulares adicionarem músicas.

O endereço acessível pelos celulares é mostrado no terminal como `Celulares`. Os dispositivos precisam estar na mesma rede Wi-Fi, e não em uma rede de convidados.

## Recursos

- Pesquisa e adição de músicas pelo celular e pelo PC.
- Fila compartilhada em tempo real.
- Seleção, remoção e reordenação por setas; arrastar disponível no PC.
- Reprodução contínua, aleatória, autoplay e busca automática de artistas brasileiros por gênero.
- Modo somente áudio no PC; a qualidade pode ser ajustada no menu do player do YouTube.
- A posição da faixa atual é lembrada ao recarregar ou reabrir o painel no mesmo navegador.
- Histórico JSON das configurações em `data/config_history.json`.
- API para consultar o estado da fila e controlar a reprodução.

## Dependências

As dependências estão em `requirements.txt`:

- `yt-dlp` para pesquisar vídeos no YouTube.
- `qrcode` e `pillow` para gerar o QR code do controle remoto.

## Estrutura do projeto

- `src/`: servidor Python; `static/`: interface e recursos visuais.
- `config/`: gêneros; `data/`: histórico de configurações e fila salva.
- `scripts/`: verificação e empacotamento; `packaging/`: wheelhouse offline.
- `docs/`: visão do produto, planos e avisos de terceiros.
- `app.py` e `iniciar-fila.cmd` permanecem na raiz para iniciar o app com os comandos conhecidos.

## Pacote portátil para Windows

Para montar uma cópia pronta para guardar e executar sem instalar Python no computador de destino, conecte-se à internet no computador de montagem e execute no PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\empacotar-portable.ps1
```

O ZIP em `dist\RodaSom-portable.zip` inclui o projeto, Python 3.13, Deno, as bibliotecas Python e os wheels para futuras instalações offline. Ele começa sem fila ou histórico de configurações salvos. Extraia o ZIP e execute `iniciar-fila.cmd`. O pacote é para Windows 64-bit; o Python portátil e o Deno ficam dentro da pasta do app, sem alterar o PATH global.

Para baixar versões novas das bibliotecas e atualizar o pacote, use `powershell -ExecutionPolicy Bypass -File .\scripts\empacotar-portable.ps1 -AtualizarDependencias` enquanto estiver online. Sem essa opção, o empacotador reaproveita o wheelhouse e os runtimes locais.

O JavaScript da interface roda no navegador. O Deno incluído é usado pelo `yt-dlp` para processar o YouTube. O wheelhouse fica em `packaging/wheelhouse-win-amd64-py313` e só contém wheels gerados durante a montagem do pacote.

Os gêneros ficam em `config/`; o histórico de configurações e a fila ficam em `data/`. A documentação de produto e os planos ficam em `docs/`.

## Licença

Este projeto está disponível sob a licença [MIT](LICENSE).
