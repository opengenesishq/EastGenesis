import { PROJECT_TEST_TRANSLATIONS } from './projectTestTranslations'
import { PROJECT_DEBUG_TRANSLATIONS } from './projectDebugTranslations'
import { PROJECT_REFACTOR_TRANSLATIONS } from './projectRefactorTranslations'

export const WORKBENCH_TRANSLATIONS = {
  ...PROJECT_TEST_TRANSLATIONS,
  ...PROJECT_DEBUG_TRANSLATIONS,
  ...PROJECT_REFACTOR_TRANSLATIONS,
  deskSources: { zh: '资料', en: 'Sources' },
  deskKnowledge: { zh: '知识库', en: 'Knowledge' },
  projectReviewTitle: { zh: '检查与提交', en: 'Review and commit' },
  projectReviewTestsStale: { zh: '测试结果可能已过期，请核对当前版本', en: 'This result may be out of date. Check the current revision.' },
  projectReviewTestEvidenceFailed: { zh: '测试证据待核对', en: 'Check the test evidence' },
  projectReviewNoTests: { zh: '未配置测试', en: 'No tests configured' },
  projectReviewTestsPassed: { zh: '所选命令当时通过', en: 'Selected command passed at the time' },
  projectReviewTestsFailed: { zh: '测试未通过', en: 'Tests did not pass' },
  projectReviewNeedsTest: { zh: '等待测试', en: 'Tests required' },
  projectReviewPendingChanges: { zh: '项未暂存改动', en: 'unstaged changes' },
  projectReviewScopeMismatch: { zh: '暂存内容与测试版本不同，请核对范围后再提交。', en: 'Staged changes differ from the tested version. Review the selection before committing.' },
  projectReviewCommandChanged: { zh: '原测试命令已变更或移除，请检查配置并重新测试。', en: 'The previous test command changed or disappeared. Check the configuration and test again.' },
  projectReviewRunDefault: { zh: '运行默认测试', en: 'Run default test' },
  projectReviewUndo: { zh: '撤销改动', en: 'Undo changes' }
} as const
