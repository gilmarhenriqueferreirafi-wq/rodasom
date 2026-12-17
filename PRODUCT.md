# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Uma pessoa controla a reprodução pelo computador; as outras pessoas na mesma rede Wi-Fi usam seus celulares para pesquisar e pedir músicas.

## Product Purpose

RodaSom é um servidor local para controlar uma fila de músicas do YouTube em tempo real. O sucesso é permitir que o grupo compartilhe pedidos enquanto uma pessoa mantém a reprodução sob controle no computador.

## Positioning

O grupo entra na fila pela rede local, sem precisar instalar um aplicativo nos celulares; o computador hospeda e controla a sala.

## Operating Context

O servidor é iniciado no Windows pelo `iniciar-fila.cmd` ou manualmente com Python. Os celulares precisam estar na mesma rede Wi-Fi. O painel do computador mostra um QR para entrar na sala; a página de conexão permite pedir uma música ou, quando disponível, conectar ao Wi-Fi. A busca e reprodução usam o YouTube.

## Capabilities and Constraints

- O painel permite pesquisar e adicionar faixas, controlar a reprodução, organizar a fila e configurar modos de reprodução.
- O controle remoto em `/remote` permite pesquisar faixas e acompanhar a fila; permissões definem se os celulares podem reordenar ou selecionar a faixa atual.
- `/conectar` oferece acesso ao controle remoto e ao QR do Wi-Fi quando os dados estão disponíveis.
- O servidor depende de acesso à internet para os recursos do YouTube; o acesso dos celulares é pela rede local.
- A leitura da senha Wi-Fi salva no Windows pode falhar conforme as permissões do sistema; nesse caso, o terminal pede a senha para gerar o QR.

## Evidence on Hand

- README e instruções de inicialização: `README.md`, `iniciar-fila.cmd`.
- Código do servidor e páginas: `app.py`, `static/index.html`, `static/remote.html`, `static/connect.html`.
- A interface existente confirma os controles da fila, preferências gerais, gêneros e modo somente áudio.

## Runtime Layout

- Código Python em `src/`; `app.py` na raiz preserva o comando antigo.
- Interface em `static/`; dependências em `requirements.txt`; verificação e empacotamento em `scripts/`.
- A distribuição portátil guarda Python e Deno em `runtime/`, wheels em `wheelhouse-win-amd64-py313` e a fila em `data/runtime/`.

## Product Principles

- Pedidos do grupo devem chegar à pessoa que controla a reprodução em tempo real.
- O fluxo pelo celular deve ser simples e funcionar no navegador da rede local.
- A pessoa no computador precisa manter controle claro sobre reprodução e fila.
- Os estados de conexão e disponibilidade devem ser comunicados de forma direta.
