# Rocketbox crowd conversion

The street crowd (`public/models/people/*.glb`) comes from the Microsoft Rocketbox Avatar
Library (MIT). To rebuild it:

1. Download each avatar's `Export/<Name>.fbx` and its `Textures/*.tga` from
   `https://github.com/microsoft/Microsoft-Rocketbox/tree/master/Assets/Avatars/Adults/<Name>`
   into `<dl>/<Name>/`.
2. Prepare the textures (Pillow + NumPy). `avatars.txt` lists each avatar, its texture code,
   sex, target skin tone (sRGB) and how much to darken brown hair:

       python3 -I rb_tex.py <dl>/<Name> <code> <tex>/<Name> <r,g,b> <hairDarken>

3. Convert with Blender's Python module (`pip install bpy`):

       python -I rb_convert.py -- <dl>/<Name>/<Name>.fbx <tex>/<Name> <out>/<id>.glb <out>/<id>.json

   Biped bones are renamed to the game's names (Hips, Spine, LeftArm, ...), materials rebuilt
   from the prepared textures, and the clothing colours sampled for the far-LOD figures (they
   are copied by hand into `CROWD` in `src/player/HumanAssets.ts`).
