import apiCall from './api';

const questionTypeService = {
  getAllQuestionTypes: async () => {
    return apiCall('/QuestionType');
  },

  createQuestionType: async (data) => {
    return apiCall('/QuestionType', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  deleteQuestionType: async (id) => {
    return apiCall(`/QuestionType/${id}`, {
      method: 'DELETE'
    });
  },

  bulkImportQuestionTypes: async (items) => {
    return apiCall('/QuestionType/bulk-import', {
      method: 'POST',
      body: JSON.stringify({ items })
    });
  }
};

export default questionTypeService;
