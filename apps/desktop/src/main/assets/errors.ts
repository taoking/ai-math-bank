export class AssetNotFoundError extends Error {
  override name = 'AssetNotFoundError'

  constructor(id: string) {
    super(`AssetNotFoundError: asset ${id} does not exist`)
  }
}

export class InvalidAssetError extends Error {
  override name = 'InvalidAssetError'

  constructor(message: string) {
    super(`InvalidAssetError: ${message}`)
  }
}
