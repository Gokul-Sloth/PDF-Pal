# Builds Ghostscript as WebAssembly for PDF Pal.
#
# To update Ghostscript, set GS_VERSION to a release from
# https://github.com/ArtifexSoftware/ghostpdl/tags and run, from the project root:
#
#   docker build --output src/lib ghostscript
#
# This replaces src/lib/gs.js and src/lib/gs.wasm.
# Configure and linker flags are based on https://github.com/okathira/ghostpdl-wasm (AGPL-3.0).

FROM emscripten/emsdk:4.0.13 AS builder

ARG GS_VERSION=10.08.1

RUN apt-get update && apt-get install --yes --no-install-recommends autoconf automake

RUN git clone --depth 1 --branch "ghostpdl-${GS_VERSION}" \
    https://github.com/ArtifexSoftware/ghostpdl.git /ghostpdl

WORKDIR /ghostpdl

# STACK_SIZE: the Emscripten default of 64 KB is too small for Ghostscript. INITIAL_MEMORY must fit it.
# MAXIMUM_MEMORY: allows large PDFs (the app accepts files up to 200 MB).
RUN NOCONFIGURE=1 ./autogen.sh \
    && OPT="-Os -g0 -flto -ffunction-sections -fdata-sections" \
    && LINK="-sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker -sINVOKE_RUN=0 -sFILESYSTEM=1 -sEXPORTED_RUNTIME_METHODS=FS,callMain -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=64MB -sMAXIMUM_MEMORY=4GB -sSTACK_SIZE=5MB" \
    && emconfigure ./configure \
        --host="$(emcc -dumpmachine)" --build="$(./config.guess)" \
        --disable-contrib --disable-cups --disable-dbus --disable-fontconfig --disable-gtk \
        --without-libpaper --without-libidn --without-pdftoraster --without-ijs --without-x \
        --with-drivers=BMP,JPEG,PNG,PS,TIFF \
        CFLAGS="$OPT" CXXFLAGS="$OPT" LDFLAGS="$OPT $LINK" \
    && emmake make -j"$(nproc)" bin/gs

FROM scratch
COPY --from=builder /ghostpdl/bin/gs /gs.js
COPY --from=builder /ghostpdl/bin/gs.wasm /gs.wasm
