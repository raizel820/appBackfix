/**
 * Backup Service
 * Handles backup creation, restoration, and management for AppSplitQR
 */

import { db } from '@/lib/db';
import { writeFileSync, readFileSync, existsSync, unlinkSync, mkdirSync, statSync, readdirSync } from 'fs';
import { join } from 'path';
import { createHash } from 'crypto';

// Backup storage directory
const BACKUP_DIR = join(process.cwd(), 'backups');
// Logo files directory
const LOGOS_DIR = join(process.cwd(), 'public', 'logos');

// Ensure backup directory exists
if (!existsSync(BACKUP_DIR)) {
  mkdirSync(BACKUP_DIR, { recursive: true });
}

// Data type definitions with their model names
export const DATA_TYPES = {
  // Company Settings
  company: { name: 'Company', model: 'company', category: 'settings' },
  companyProfiles: { name: 'Activity Profiles', model: 'companyProfile', category: 'settings' },
  companyLogos: { name: 'Company Logos', model: 'companyLogo', category: 'settings' },
  pdfConfiguration: { name: 'PDF Configuration', model: 'pDFConfiguration', category: 'settings' },
  qrCodeSettings: { name: 'QR Code Settings', model: 'qRCodeSettings', category: 'settings' },
  
  // Business Data
  customers: { name: 'Customers', model: 'customer', category: 'business' },
  machineFamilies: { name: 'Machine Families', model: 'machineFamily', category: 'business' },
  machineModels: { name: 'Machine Models', model: 'machineModel', category: 'business' },
  specTemplates: { name: 'Spec Templates', model: 'specTemplate', category: 'business' },
  specDefinitions: { name: 'Spec Definitions', model: 'specDefinition', category: 'business' },
  modelSpecs: { name: 'Model Specs', model: 'modelSpec', category: 'business' },
  
  // Orders & Documents
  orders: { name: 'Orders', model: 'order', category: 'orders' },
  orderItems: { name: 'Order Items', model: 'orderItem', category: 'orders' },
  documentSplits: { name: 'Document Splits', model: 'documentSplit', category: 'orders' },
  
  // Number Management
  orderNumbers: { name: 'Order Numbers', model: 'orderNumber', category: 'numbers' },
  orderNumbersYear: { name: 'Order Numbers (Year)', model: 'orderNumbers', category: 'numbers' },
  invoiceNumbers: { name: 'Invoice Numbers', model: 'invoiceNumbers', category: 'numbers' },
  proformaNumbers: { name: 'Proforma Numbers', model: 'proformaNumbers', category: 'numbers' },
  purchaseOrderNumbers: { name: 'Purchase Order Numbers', model: 'purchaseOrderNumbers', category: 'numbers' },
  deliveryNumbers: { name: 'Delivery Numbers', model: 'deliveryNumbers', category: 'numbers' },
  serialNumberCounter: { name: 'Serial Number Counters', model: 'serialNumberCounter', category: 'numbers' },
  
  // Audit & Logs
  auditLogs: { name: 'Audit Logs', model: 'auditLog', category: 'audit' },
  customerSearch: { name: 'Customer Search Index', model: 'customerSearch', category: 'audit' },
  orderSearch: { name: 'Order Search Index', model: 'orderSearch', category: 'audit' },
  serialSearch: { name: 'Serial Search Index', model: 'serialSearch', category: 'audit' },
  
  // File Management
  files: { name: 'Files', model: 'file', category: 'files' },
  fileSequences: { name: 'File Sequences', model: 'fileSequence', category: 'files' },
  fileRevisions: { name: 'File Revisions', model: 'fileRevision', category: 'files' },
  verificationTokens: { name: 'Verification Tokens', model: 'verificationToken', category: 'files' },
} as const;

export type DataTypeKey = keyof typeof DATA_TYPES;

export interface BackupOptions {
  description?: string;
  dataTypes: DataTypeKey[];
  dateFrom?: Date;
  dateTo?: Date;
  createdBy?: string;
}

export interface BackupData {
  version: string;
  appVersion: string;
  createdAt: string;
  metadata: {
    description?: string;
    dataTypes: string[];
    dateRange?: {
      from?: string;
      to?: string;
    };
    recordCount: number;
    logoFilesCount?: number;
  };
  data: Record<string, any[]>;
  logoFiles?: {
    filename: string;
    originalName: string;
    fileType: string;
    data: string; // base64 encoded
  }[];
  checksum: string;
}

export interface RestoreResult {
  success: boolean;
  message: string;
  details: {
    [key: string]: {
      success: boolean;
      count: number;
      error?: string;
    };
  };
}

/**
 * Generate a unique filename for backup
 */
function generateBackupFilename(): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `backup-${timestamp}.json`;
}

/**
 * Calculate checksum for backup data
 */
function calculateChecksum(data: string): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Read all logo files from the logos directory
 */
function readLogoFiles(): { filename: string; originalName: string; fileType: string; data: string }[] {
  const logoFiles: { filename: string; originalName: string; fileType: string; data: string }[] = [];
  
  if (!existsSync(LOGOS_DIR)) {
    return logoFiles;
  }
  
  try {
    const files = readdirSync(LOGOS_DIR);
    for (const file of files) {
      const filePath = join(LOGOS_DIR, file);
      const fileStat = statSync(filePath);
      
      // Skip directories
      if (fileStat.isDirectory()) continue;
      
      // Determine file type from extension
      const ext = file.split('.').pop()?.toLowerCase() || '';
      const mimeTypes: Record<string, string> = {
        'jpg': 'image/jpeg',
        'jpeg': 'image/jpeg',
        'png': 'image/png',
        'gif': 'image/gif',
        'webp': 'image/webp',
      };
      const fileType = mimeTypes[ext] || 'application/octet-stream';
      
      // Read file and convert to base64
      const fileData = readFileSync(filePath);
      const base64Data = fileData.toString('base64');
      
      logoFiles.push({
        filename: file,
        originalName: file, // We'll get the original name from database
        fileType,
        data: base64Data,
      });
    }
  } catch (error) {
    console.error('Error reading logo files:', error);
  }
  
  return logoFiles;
}

/**
 * Write logo files to the logos directory
 */
function writeLogoFiles(logoFiles: { filename: string; originalName: string; fileType: string; data: string }[]): { success: number; failed: number; errors: string[] } {
  const result = { success: 0, failed: 0, errors: [] as string[] };
  
  // Ensure logos directory exists
  if (!existsSync(LOGOS_DIR)) {
    mkdirSync(LOGOS_DIR, { recursive: true });
  }
  
  for (const logo of logoFiles) {
    try {
      const filePath = join(LOGOS_DIR, logo.filename);
      const buffer = Buffer.from(logo.data, 'base64');
      writeFileSync(filePath, buffer);
      result.success++;
    } catch (error: any) {
      result.failed++;
      result.errors.push(`${logo.filename}: ${error.message}`);
    }
  }
  
  return result;
}

/**
 * Fetch data from database based on data type and date range
 */
async function fetchDataForType(
  dataType: DataTypeKey,
  dateFrom?: Date,
  dateTo?: Date
): Promise<any[]> {
  const modelInfo = DATA_TYPES[dataType];
  if (!modelInfo) {
    throw new Error(`Unknown data type: ${dataType}`);
  }

  // Build date filter if applicable
  const dateFilter: any = {};
  if (dateFrom || dateTo) {
    if (dateFrom) dateFilter.gte = dateFrom;
    if (dateTo) dateFilter.lte = dateTo;
  }

  // Fetch data based on model
  // @ts-ignore - Dynamic model access
  const model = db[modelInfo.model];
  if (!model) {
    throw new Error(`Model not found: ${modelInfo.model}`);
  }

  // Apply date filter only if dates are provided and model has createdAt
  const hasCreatedAt = [
    'customer', 'order', 'orderItem', 'auditLog', 'file', 
    'fileRevision', 'verificationToken', 'companyLogo',
    'companyProfile', 'specTemplate', 'specDefinition', 'modelSpec',
    'machineFamily', 'machineModel', 'documentSplit'
  ].includes(modelInfo.model);

  const whereClause = (dateFrom || dateTo) && hasCreatedAt 
    ? { createdAt: dateFilter }
    : {};

  try {
    const data = await model.findMany({ where: whereClause });
    return data;
  } catch (error: any) {
    console.error(`Error fetching ${dataType}:`, error);
    throw error;
  }
}

/**
 * Create a backup
 */
export async function createBackup(options: BackupOptions): Promise<{
  id: string;
  filename: string;
  fileSize: number;
  recordCount: number;
  logoFilesCount?: number;
}> {
  const { description, dataTypes, dateFrom, dateTo, createdBy } = options;

  if (!dataTypes || dataTypes.length === 0) {
    throw new Error('No data types selected for backup');
  }

  // Generate filename
  const filename = generateBackupFilename();
  const filePath = join(BACKUP_DIR, filename);

  // Fetch all selected data
  const backupData: Record<string, any[]> = {};
  let totalRecords = 0;
  const errors: string[] = [];

  for (const dataType of dataTypes) {
    try {
      const data = await fetchDataForType(dataType, dateFrom, dateTo);
      backupData[dataType] = data;
      totalRecords += data.length;
    } catch (error: any) {
      errors.push(`${dataType}: ${error.message}`);
      backupData[dataType] = [];
    }
  }

  // Read logo files if companyLogos is selected
  let logoFiles: { filename: string; originalName: string; fileType: string; data: string }[] = [];
  if (dataTypes.includes('companyLogos')) {
    logoFiles = readLogoFiles();
    // Enrich logo files with original names from database
    const logoRecords = backupData.companyLogos || [];
    for (const logoFile of logoFiles) {
      const record = logoRecords.find((r: any) => r.filename === logoFile.filename);
      if (record) {
        logoFile.originalName = record.originalName;
      }
    }
  }

  // Build backup object
  const backup: BackupData = {
    version: '1.1', // Updated version to indicate logo files support
    appVersion: 'AppSplitQR v1.0',
    createdAt: new Date().toISOString(),
    metadata: {
      description,
      dataTypes: [...dataTypes],
      dateRange: {
        from: dateFrom?.toISOString(),
        to: dateTo?.toISOString(),
      },
      recordCount: totalRecords,
      logoFilesCount: logoFiles.length,
    },
    data: backupData,
    logoFiles: logoFiles.length > 0 ? logoFiles : undefined,
    checksum: '', // Will be calculated below
  };

  // Calculate checksum
  const backupString = JSON.stringify({ ...backup, checksum: '' });
  backup.checksum = calculateChecksum(backupString);

  // Write backup file
  const fullBackupString = JSON.stringify(backup, null, 2);
  writeFileSync(filePath, fullBackupString, 'utf-8');

  // Get file size
  const stats = statSync(filePath);
  const fileSize = stats.size;

  // Create backup record in database
  const backupRecord = await db.backup.create({
    data: {
      filename,
      description: description || null,
      fileSize,
      dataTypes: JSON.stringify(dataTypes),
      dateFrom: dateFrom || null,
      dateTo: dateTo || null,
      status: errors.length > 0 ? (dataTypes.length > errors.length ? 'partial' : 'failed') : 'completed',
      errorMessage: errors.length > 0 ? errors.join('; ') : null,
      recordCount: totalRecords,
      createdBy: createdBy || null,
    },
  });

  return {
    id: backupRecord.id,
    filename,
    fileSize,
    recordCount: totalRecords,
    logoFilesCount: logoFiles.length,
  };
}

/**
 * Validate a backup file
 */
export function validateBackupFile(content: string): {
  valid: boolean;
  error?: string;
  backup?: BackupData;
} {
  try {
    const backup = JSON.parse(content) as BackupData;

    // Check required fields
    if (!backup.version) {
      return { valid: false, error: 'Missing version field' };
    }
    if (!backup.createdAt) {
      return { valid: false, error: 'Missing createdAt field' };
    }
    if (!backup.data) {
      return { valid: false, error: 'Missing data field' };
    }
    if (!backup.metadata) {
      return { valid: false, error: 'Missing metadata field' };
    }

    // Verify checksum
    const checksumData = { ...backup, checksum: '' };
    const calculatedChecksum = calculateChecksum(JSON.stringify(checksumData));
    if (backup.checksum && backup.checksum !== calculatedChecksum) {
      return { valid: false, error: 'Checksum verification failed - file may be corrupted' };
    }

    return { valid: true, backup };
  } catch (error: any) {
    return { valid: false, error: `Invalid JSON format: ${error.message}` };
  }
}

/**
 * Restore data from backup
 */
export async function restoreBackup(
  backupData: BackupData,
  options: {
    overwrite?: boolean;
    dataTypes?: DataTypeKey[];
  } = {}
): Promise<RestoreResult> {
  const { overwrite = false, dataTypes } = options;
  const result: RestoreResult = {
    success: true,
    message: 'Restore completed',
    details: {},
  };

  // Filter data types if specified
  const typesToRestore = dataTypes || (Object.keys(backupData.data) as DataTypeKey[]);

  for (const dataType of typesToRestore) {
    const data = backupData.data[dataType];
    if (!data || !Array.isArray(data)) {
      result.details[dataType] = { success: false, count: 0, error: 'No data found' };
      continue;
    }

    const modelInfo = DATA_TYPES[dataType as DataTypeKey];
    if (!modelInfo) {
      result.details[dataType] = { success: false, count: 0, error: 'Unknown data type' };
      continue;
    }

    try {
      // @ts-ignore - Dynamic model access
      const model = db[modelInfo.model];
      if (!model) {
        result.details[dataType] = { success: false, count: 0, error: 'Model not found' };
        continue;
      }

      let restoredCount = 0;

      if (overwrite) {
        // Delete existing data first (for certain models)
        // Skip deletion for company data to preserve settings
        if (!['company', 'pdfConfiguration', 'qrCodeSettings'].includes(modelInfo.model)) {
          await model.deleteMany({});
        }
      }

      // Insert data
      for (const record of data) {
        try {
          // Remove fields that might cause issues
          const cleanRecord = { ...record };
          delete cleanRecord.id; // Let Prisma generate new IDs
          
          await model.create({
            data: cleanRecord,
          });
          restoredCount++;
        } catch (recordError: any) {
          // Record might already exist or have constraint violations
          // Try update instead
          if (record.id) {
            try {
              await model.create({
                data: record,
              });
              restoredCount++;
            } catch {
              // Skip this record
            }
          }
        }
      }

      result.details[dataType] = { success: true, count: restoredCount };
    } catch (error: any) {
      result.details[dataType] = { success: false, count: 0, error: error.message };
      result.success = false;
    }
  }

  // Restore logo files if present in backup
  if (backupData.logoFiles && backupData.logoFiles.length > 0) {
    const logoResult = writeLogoFiles(backupData.logoFiles);
    result.details['logoFiles'] = {
      success: logoResult.failed === 0,
      count: logoResult.success,
      error: logoResult.errors.length > 0 ? logoResult.errors.join('; ') : undefined,
    };
  }

  // Update overall message
  const successCount = Object.values(result.details).filter(d => d.success).length;
  const totalCount = Object.keys(result.details).length;
  result.message = `Restored ${successCount}/${totalCount} data types`;

  return result;
}

/**
 * Get backup history
 */
export async function getBackupHistory(): Promise<any[]> {
  const backups = await db.backup.findMany({
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  return backups.map(backup => ({
    id: backup.id,
    filename: backup.filename,
    description: backup.description,
    fileSize: backup.fileSize,
    dataTypes: JSON.parse(backup.dataTypes),
    dateFrom: backup.dateFrom,
    dateTo: backup.dateTo,
    status: backup.status,
    errorMessage: backup.errorMessage,
    recordCount: backup.recordCount,
    createdAt: backup.createdAt,
  }));
}

/**
 * Get backup file path
 */
export function getBackupFilePath(filename: string): string | null {
  const filePath = join(BACKUP_DIR, filename);
  if (existsSync(filePath)) {
    return filePath;
  }
  return null;
}

/**
 * Read backup file content
 */
export function readBackupFile(filename: string): string | null {
  const filePath = join(BACKUP_DIR, filename);
  if (existsSync(filePath)) {
    return readFileSync(filePath, 'utf-8');
  }
  return null;
}

/**
 * Delete a backup
 */
export async function deleteBackup(id: string): Promise<boolean> {
  const backup = await db.backup.findUnique({ where: { id } });
  if (!backup) {
    return false;
  }

  // Delete file
  const filePath = join(BACKUP_DIR, backup.filename);
  if (existsSync(filePath)) {
    unlinkSync(filePath);
  }

  // Delete database record
  await db.backup.delete({ where: { id } });

  return true;
}

/**
 * Get backup statistics
 */
export async function getBackupStats(): Promise<{
  totalBackups: number;
  totalSize: number;
  lastBackup: Date | null;
}> {
  const backups = await db.backup.findMany({
    where: { status: 'completed' },
  });

  return {
    totalBackups: backups.length,
    totalSize: backups.reduce((sum, b) => sum + b.fileSize, 0),
    lastBackup: backups.length > 0 
      ? backups.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0].createdAt 
      : null,
  };
}

/**
 * Get data type statistics for backup preview
 */
export async function getDataTypeStats(): Promise<{
  [key in DataTypeKey]?: { count: number };
}> {
  const stats: { [key: string]: { count: number } } = {};

  for (const [key, modelInfo] of Object.entries(DATA_TYPES)) {
    try {
      // @ts-ignore - Dynamic model access
      const model = db[modelInfo.model];
      if (model) {
        const count = await model.count();
        stats[key] = { count };
      }
    } catch {
      stats[key] = { count: 0 };
    }
  }

  return stats as { [key in DataTypeKey]?: { count: number } };
}
