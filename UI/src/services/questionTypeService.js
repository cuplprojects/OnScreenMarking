import apiCall from './api';

const questionTypeService = {
  getAllQuestionTypes: async (params = {}) => {
    const query = new URLSearchParams();
    if (params.page) query.append('page', params.page);
    if (params.pageSize !== undefined) query.append('pageSize', params.pageSize);
    if (params.search) query.append('search', params.search);
    if (params.sortField) query.append('sortField', params.sortField);
    if (params.sortOrder) query.append('sortOrder', params.sortOrder);

    const queryString = query.toString();
    return apiCall(`/QuestionType${queryString ? `?${queryString}` : ''}`);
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
