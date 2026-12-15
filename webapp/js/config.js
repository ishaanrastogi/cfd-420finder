// =============================================================================
//  Site configuration.
//
//  ACCESS PASSPHRASE
//  The site asks for a passphrase before it opens. Only a SHA-256 hash is
//  stored here, never the passphrase itself. To change it, run:
//     node -e "console.log(require('crypto').createHash('sha256').update('cfd420|' + 'NEW-PASSPHRASE').digest('hex'))"
//  and paste the output into PASSPHRASE_SHA256.
//
//  Note: GitHub Pages is static hosting, so this is an access screen, not
//  server-side security. The repository is public, so the code itself is
//  readable by anyone. No vehicle or customer data is ever uploaded; all
//  data stays in the browser that recorded it.
// =============================================================================
export const PASSPHRASE_SHA256 = '5bc4f312c77ef812f12ec56387dd53f92837c7377de7b3d5f3b65cc55e744ab2';
export const PASSPHRASE_SALT = 'cfd420|';

export const APP_VERSION = '1.0.0';
export const REPO_URL = 'https://github.com/ishaanrastogi/cfd-420finder';
export const DOCS_URL = REPO_URL + '/tree/main/docs';
