import { defineEventHandler } from 'h3'
import { log } from '../utils/log'

export default defineEventHandler(() => ({ log: log.splice(0) }))
