// Phaser runs Moth: its loop steps the game, its renderer draws it, its input taps.
class Sky extends Phaser.GameObjects.GameObject {
  constructor(scene) {
    super(scene, "Sky");
  }
  renderCanvas(renderer) {
    const c = renderer.currentContext;
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    draw();
    c.restore();
  }
}
class MothScene extends Phaser.Scene {
  constructor() {
    super("moth");
  }
  create() {
    this.add.existing(new Sky(this));
    this.input.on("pointerdown", (pointer) => onPoint(pointer.event));
    this.input.keyboard.on("keydown", onKey);
    window.fitPhaser = () => {
      this.scale.setZoom(1 / dpr);
      this.scale.resize(Math.floor(W * dpr), Math.floor(H * dpr));
    };
    resize();
  }
  update(time) {
    frame(time);
  }
}
window.game = new Phaser.Game({
  type: Phaser.CANVAS,
  canvas: cv,
  width: cv.width,
  height: cv.height,
  transparent: true,
  banner: false,
  audio: { noAudio: true },
  input: { activePointers: 4 },
  scale: { mode: Phaser.Scale.NONE, zoom: 1 / dpr },
  scene: MothScene,
});
