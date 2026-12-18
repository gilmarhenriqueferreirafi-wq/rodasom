# Wheelhouse offline do RodaSom

`scripts/empacotar-portable.ps1` preenche esta pasta com os wheels para Windows 64-bit e Python 3.13. O lançador instala e atualiza as bibliotecas daqui com `pip --no-index`; a pasta completa também vai dentro do pacote portátil.

Para criar uma cópia para outro computador, execute `.\scripts\empacotar-portable.ps1` na raiz do projeto enquanto estiver conectado à internet. A instalação do pacote já montado funciona sem acesso ao PyPI.
