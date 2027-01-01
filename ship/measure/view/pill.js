// A rounded text label that faces the viewer.
import { CanvasTexture, Sprite, SpriteMaterial, SRGBColorSpace } from 'three'

export const PILL_HEIGHT = 30 // css px
export const overlay = (extra) => ({ color: 0xffffff, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, ...extra })

export class Pill {
  constructor({ fill = 'rgba(255,255,255,.96)', ink = '#111' } = {}) {
    this.fill = fill
    this.ink = ink
    this.canvas = document.createElement('canvas')
    this.sprite = new Sprite(new SpriteMaterial(overlay()))
    this.sprite.renderOrder = 30
    this.text = ''
    this.width = 0
  }

  setText(text) {
    if (text === this.text) return
    this.text = text
    const k = 3, c = this.canvas.getContext('2d'), font = `600 ${16 * k}px -apple-system, system-ui, sans-serif`
    c.font = font
    this.width = Math.ceil(c.measureText(text).width / k) + 24
    this.canvas.width = this.width * k
    this.canvas.height = PILL_HEIGHT * k
    c.fillStyle = this.fill
    c.beginPath()
    c.roundRect(0, 0, this.canvas.width, this.canvas.height, (PILL_HEIGHT * k) / 2)
    c.fill()
    c.font = font
    c.fillStyle = this.ink
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(text, this.canvas.width / 2, this.canvas.height / 2 + k)
    // The size changed, so the GPU texture has to be recreated.
    this.sprite.material.map?.dispose()
    this.sprite.material.map = new CanvasTexture(this.canvas)
    this.sprite.material.map.colorSpace = SRGBColorSpace
    this.sprite.material.needsUpdate = true
  }

  dispose() { this.sprite.material.map?.dispose(); this.sprite.material.dispose() }
}
