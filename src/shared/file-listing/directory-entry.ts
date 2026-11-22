export type DirEntry = {
  name: string
  isDirectory: boolean
  isSymlink: boolean
  mtimeMs?: number
  birthtimeMs?: number
}
