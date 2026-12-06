import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { TelegramService } from '../telegram/telegram.service';
import { DriverBotHandlers } from './driver-bot.handlers';

/**
 * Memasang handler driver ke bot lalu menyalakan polling (mode lokal). Handler dipasang sebelum
 * polling dimulai supaya tidak ada update yang lolos tanpa penangan.
 */
@Injectable()
export class DriverBotService implements OnApplicationBootstrap {
  constructor(
    private readonly telegram: TelegramService,
    private readonly handlers: DriverBotHandlers,
  ) {}

  onApplicationBootstrap(): void {
    const bot = this.telegram.bot;
    if (!bot) return;

    const privateChat = bot.chatType('private');
    privateChat.command('start', (ctx) => this.handlers.onStart(ctx));
    privateChat.command('menu', (ctx) => this.handlers.onMenu(ctx));
    privateChat.command('order', (ctx) => this.handlers.onOrder(ctx));
    privateChat.command('bantuan', (ctx) => this.handlers.onHelp(ctx));
    bot.on('callback_query:data', (ctx) => this.handlers.onCallback(ctx));
    privateChat.on('message', (ctx) => this.handlers.onUnknownMessage(ctx));
    this.telegram.start();
  }
}
