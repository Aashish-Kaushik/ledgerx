import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { envSchema } from './config/env.schema.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { WalletsModule } from './modules/wallets/wallets.module.js';
import { LedgerModule } from './modules/ledger/ledger.module.js';
import { TransfersModule } from './modules/transfers/transfers.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { OutboxModule } from './modules/outbox/outbox.module.js';
import { ReconciliationModule } from './modules/reconciliation/reconciliation.module.js';
import { AuditModule } from './modules/audit/audit.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: envSchema,
    }),
    AuthModule,
    WalletsModule,
    LedgerModule,
    TransfersModule,
    PaymentsModule,
    OutboxModule,
    ReconciliationModule,
    AuditModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
