module.exports = {
  ...require('./.config/jest.config'),
  setupFilesAfterEnv: ['<rootDir>/.config/jest-setup.js'],
};
